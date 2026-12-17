#include "indexer.h"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <filesystem>
#include <thread>
#include <unordered_set>
#include <vector>

#include "database.h"
#include "extractor.h"
#include "file_walker.h"
#include "json_writer.h"
#include "resolver.h"
#include "store.h"
#include "text_utils.h"

namespace fs = std::filesystem;

namespace skelton {

namespace {

constexpr std::int64_t kMaxFileBytes = 1024 * 1024;  // bigger files are almost always generated

enum class Outcome { Parsed, SameContent, Unreadable };

// A file whose size or date changed. Workers read it, then parse it only if its content changed.
struct Job {
  const SourceFile* file = nullptr;
  const StoredFile* stored = nullptr;  // null for a new file
  Outcome outcome = Outcome::Unreadable;
  std::string hash;
  FileExtract extract;
};

void processJob(Job& job, Extractor& extractor) {
  const auto source = readFile(job.file->absPath);
  if (!source) return;  // stays Unreadable
  job.hash = hashContent(*source);
  if (job.stored && job.stored->hash == job.hash) {
    job.outcome = Outcome::SameContent;
    return;
  }
  job.extract = extractor.extract(job.file->relPath, job.file->language, *source);
  job.outcome = Outcome::Parsed;
}

void runJobs(std::vector<Job>& jobs, unsigned requestedThreads) {
  if (jobs.empty()) return;
  unsigned threads = requestedThreads ? requestedThreads : std::max(1u, std::thread::hardware_concurrency());
  threads = std::min<unsigned>(threads, static_cast<unsigned>(jobs.size()));
  std::atomic<std::size_t> next{0};
  auto worker = [&jobs, &next] {
    Extractor extractor;  // tree-sitter parsers are not shared between threads
    for (std::size_t i = next++; i < jobs.size(); i = next++) processJob(jobs[i], extractor);
  };
  std::vector<std::thread> pool;
  for (unsigned t = 1; t < threads; ++t) pool.emplace_back(worker);
  worker();  // the main thread works too
  for (auto& thread : pool) thread.join();
}

std::int64_t unixNow() {
  return std::chrono::duration_cast<std::chrono::seconds>(std::chrono::system_clock::now().time_since_epoch())
      .count();
}

std::int64_t countRows(Database& db, const char* sql) {
  Statement q = db.prepare(sql);
  return q.step() ? q.columnInt(0) : 0;
}

void writeMeta(Database& db, const std::string& root, bool excludeTests, std::int64_t now) {
  Statement set = db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)");
  set.bind(1, "project_root").bind(2, root).run();
  set.bind(1, "indexed_at").bind(2, std::to_string(now)).run();
  set.bind(1, "indexer_version").bind(2, SKELTON_VERSION).run();
  set.bind(1, "exclude_tests").bind(2, excludeTests ? "1" : "0").run();
}

}  // namespace

IndexSummary runIndex(const Options& options) {
  const auto started = std::chrono::steady_clock::now();
  IndexSummary summary;
  const fs::path root = fs::absolute(fromUtf8(options.root)).lexically_normal();
  const fs::path dbPath = options.dbPath.empty() ? root / ".skelton" / "graph.db" : fromUtf8(options.dbPath);
  fs::create_directories(dbPath.parent_path());
  summary.dbPath = toUtf8(dbPath);

  Database db(summary.dbPath);
  db.ensureSchema();
  const auto files = walkProject(root, IgnoreRules::load(root, options.excludeTests));
  const auto stored = loadStoredFiles(db);
  summary.filesScanned = static_cast<std::int64_t>(files.size());

  // Plan: cheap size/date check first; only files that look changed are read.
  std::vector<Job> jobs;
  std::unordered_set<std::string> present;
  for (const auto& file : files) {
    if (file.size > kMaxFileBytes) {
      ++summary.filesSkipped;
      continue;  // not in `present`: removed from the index if it was there
    }
    present.insert(file.relPath);
    const auto it = stored.find(file.relPath);
    const StoredFile* previous = it == stored.end() ? nullptr : &it->second;
    if (previous && previous->size == file.size && previous->mtime == file.mtime) {
      ++summary.filesUnchanged;
      continue;
    }
    jobs.push_back({&file, previous, Outcome::Unreadable, {}, {}});
  }
  runJobs(jobs, options.threads);

  const std::int64_t now = unixNow();
  Transaction tx(db);
  FileWriter writer(db);
  for (const auto& [path, file] : stored) {
    if (!present.count(path)) {
      writer.remove(file.id);
      ++summary.filesRemoved;
    }
  }
  for (const Job& job : jobs) {
    if (job.outcome == Outcome::Unreadable) {
      ++summary.filesSkipped;
      if (job.stored) writer.remove(job.stored->id);
    } else if (job.outcome == Outcome::SameContent) {
      ++summary.filesUnchanged;
      writer.touch(job.stored->id, job.file->mtime);
    } else {
      if (job.stored) writer.remove(job.stored->id);
      writer.write(*job.file, job.hash, job.extract, now);
      ++summary.filesIndexed;
    }
  }
  // Links only change when files do: skip the project-wide pass on a no-op run.
  const bool graphChanged = summary.filesIndexed > 0 || summary.filesRemoved > 0 ||
                            std::any_of(jobs.begin(), jobs.end(), [](const Job& j) {
                              return j.outcome == Outcome::Unreadable && j.stored != nullptr;
                            });
  if (graphChanged) resolveEdges(db);
  writeMeta(db, toUtf8(root), options.excludeTests, now);
  tx.commit();

  summary.filesWithErrors = countRows(db, "SELECT COUNT(*) FROM files WHERE has_errors = 1");
  summary.nodes = countRows(db, "SELECT COUNT(*) FROM nodes");
  summary.edges = countRows(db, "SELECT COUNT(*) FROM edges");
  summary.durationMs = std::chrono::duration_cast<std::chrono::milliseconds>(
                           std::chrono::steady_clock::now() - started).count();
  return summary;
}

std::string summaryToJson(const IndexSummary& s) {
  return JsonObject()
      .add("filesScanned", s.filesScanned)
      .add("filesIndexed", s.filesIndexed)
      .add("filesUnchanged", s.filesUnchanged)
      .add("filesRemoved", s.filesRemoved)
      .add("filesSkipped", s.filesSkipped)
      .add("filesWithErrors", s.filesWithErrors)
      .add("nodes", s.nodes)
      .add("edges", s.edges)
      .add("durationMs", s.durationMs)
      .add("dbPath", s.dbPath)
      .str();
}

}  // namespace skelton
