#include "app/indexer.h"

#include <algorithm>
#include <atomic>
#include <cstdio>
#include <mutex>
#include <optional>
#include <chrono>
#include <filesystem>
#include <thread>
#include <unordered_set>
#include <vector>

#include "store/database.h"
#include "extract/extractor.h"
#include "files/file_walker.h"
#include "util/json_writer.h"
#include "app/incremental_links.h"
#include "resolve/resolver.h"
#include "store/store.h"
#include "util/text_utils.h"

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
  bool reparse = false;  // the extractor changed: parse even if the content did not
};

void processJob(Job& job, Extractor& extractor) {
  const auto source = readFile(job.file->absPath);
  if (!source) return;  // stays Unreadable
  job.hash = hashContent(*source);
  if (job.stored && job.stored->hash == job.hash && !job.reparse) {
    job.outcome = Outcome::SameContent;
    return;
  }
  job.extract = extractor.extract(job.file->relPath, job.file->language, *source);
  job.outcome = Outcome::Parsed;
}

// Joins every started thread, even when starting the next one throws.
struct ThreadPool {
  std::vector<std::thread> threads;
  ~ThreadPool() {
    for (auto& t : threads) {
      if (t.joinable()) t.join();
    }
  }
};

// Progress lines for the caller (one line each, on stderr so stdout stays the JSON summary).
// Phases: scan (files found), parse (files read), save, links. Thread-safe, throttled.
class Progress {
 public:
  explicit Progress(bool enabled) : enabled_(enabled) {}
  void report(const char* phase, std::size_t done, std::size_t total) {
    if (!enabled_) return;
    std::lock_guard<std::mutex> lock(mutex_);
    std::fprintf(stderr, "progress %s %zu %zu\n", phase, done, total);
    std::fflush(stderr);
  }
  // During parsing: about every 1 % of the files, so a big project does not flood the pipe.
  // Threads may get here out of order (8 after 9): a count is never reported after a larger one.
  void parsed(std::size_t done, std::size_t total) {
    const std::size_t step = std::max<std::size_t>(1, total / 100);
    if (!enabled_ || (done % step != 0 && done != total)) return;
    std::lock_guard<std::mutex> lock(mutex_);
    if (done <= lastParsed_) return;
    lastParsed_ = done;
    std::fprintf(stderr, "progress parse %zu %zu\n", done, total);
    std::fflush(stderr);
  }

 private:
  bool enabled_;
  std::mutex mutex_;
  std::size_t lastParsed_ = 0;
};

void runJobs(std::vector<Job>& jobs, unsigned requestedThreads, Progress& progress) {
  if (jobs.empty()) return;
  unsigned threads = requestedThreads ? requestedThreads : std::max(1u, std::thread::hardware_concurrency());
  threads = std::min<unsigned>(threads, static_cast<unsigned>(jobs.size()));
  std::atomic<std::size_t> next{0};
  std::atomic<std::size_t> done{0};
  auto worker = [&jobs, &next, &done, &progress] {
    Extractor extractor;  // tree-sitter parsers are not shared between threads
    for (std::size_t i = next++; i < jobs.size(); i = next++) {
      try {
        processJob(jobs[i], extractor);
      } catch (...) {  // e.g. out of memory on one huge file: skip it, keep the others
        jobs[i].outcome = Outcome::Unreadable;
      }
      progress.parsed(++done, jobs.size());
    }
  };
  ThreadPool pool;
  for (unsigned t = 1; t < threads; ++t) pool.threads.emplace_back(worker);
  worker();  // the main thread works too
}

std::int64_t unixNow() {
  return std::chrono::duration_cast<std::chrono::seconds>(std::chrono::system_clock::now().time_since_epoch())
      .count();
}

std::string readMeta(Database& db, const char* key) {
  Statement q = db.prepare("SELECT value FROM meta WHERE key = ?");
  q.bind(1, key);
  return q.step() ? q.columnText(0) : std::string();
}

std::int64_t countRows(Database& db, const char* sql) {
  Statement q = db.prepare(sql);
  return q.step() ? q.columnInt(0) : 0;
}

void writeMeta(Database& db, const std::string& root, bool excludeTests, std::int64_t now,
               const std::string& moduleConfig) {
  Statement set = db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)");
  set.bind(1, "project_root").bind(2, root).run();
  set.bind(1, "indexed_at").bind(2, std::to_string(now)).run();
  set.bind(1, "indexer_version").bind(2, SKELTON_VERSION).run();
  set.bind(1, "exclude_tests").bind(2, excludeTests ? "1" : "0").run();
  set.bind(1, "extractor_version").bind(2, std::to_string(kExtractorVersion)).run();
  set.bind(1, "module_config").bind(2, moduleConfig).run();
}


// Cheap size/date check: only files that look changed become jobs (read and maybe parsed).
std::vector<Job> planJobs(const std::vector<SourceFile>& files,
                          const std::unordered_map<std::string, StoredFile>& stored,
                          std::unordered_set<std::string>& present, bool reparseAll, IndexSummary& summary) {
  std::vector<Job> jobs;
  for (const auto& file : files) {
    if (file.size > kMaxFileBytes) {
      ++summary.filesSkipped;
      continue;  // not in `present`: removed from the index if it was there
    }
    present.insert(file.relPath);
    const auto it = stored.find(file.relPath);
    const StoredFile* previous = it == stored.end() ? nullptr : &it->second;
    if (previous && previous->size == file.size && previous->mtime == file.mtime && !reparseAll) {
      ++summary.filesUnchanged;
      continue;
    }
    jobs.push_back({&file, previous, Outcome::Unreadable, {}, {}, reparseAll});
  }
  return jobs;
}

// How to update links after this run: only around the modified files when that is safe
// (see incremental_links.h), otherwise (no snapshot) over the whole project.
struct ChangePlan {
  std::optional<LinkSnapshot> snapshot;
  std::vector<std::string> changedPaths;
};

ChangePlan planLinkUpdate(Database& db, const std::vector<Job>& jobs,
                          const std::unordered_map<std::string, StoredFile>& stored,
                          const std::unordered_set<std::string>& present, bool reparseAll) {
  ChangePlan plan;
  if (reparseAll || stored.empty()) return plan;
  for (const auto& [path, file] : stored) {
    if (!present.count(path)) return plan;  // a removed file: imports may resolve elsewhere
  }
  std::vector<std::int64_t> changedIds;
  for (const Job& job : jobs) {
    if (job.outcome != Outcome::Parsed) continue;
    if (!job.stored) return plan;  // a new file: same
    changedIds.push_back(job.stored->id);
    plan.changedPaths.push_back(job.file->relPath);
  }
  if (!changedIds.empty()) plan.snapshot = snapshotLinks(db, changedIds);
  return plan;
}

// Writes the results of a run. Returns true when the graph changed.
bool applyJobs(Database& db, const std::vector<Job>& jobs, const std::unordered_map<std::string, StoredFile>& stored,
               const std::unordered_set<std::string>& present, std::int64_t now, IndexSummary& summary) {
  FileWriter writer(db);
  for (const auto& [path, file] : stored) {
    if (!present.count(path)) {
      writer.remove(file.id);
      ++summary.filesRemoved;
    }
  }
  for (const Job& job : jobs) {
    if (job.outcome == Outcome::Unreadable) {
      ++summary.filesSkipped;  // keep what was indexed before (a lock is often temporary)
    } else if (job.outcome == Outcome::SameContent) {
      ++summary.filesUnchanged;
      writer.touch(job.stored->id, job.file->mtime);
    } else {
      if (job.stored) writer.remove(job.stored->id);
      writer.write(*job.file, job.hash, job.extract, now);
      ++summary.filesIndexed;
    }
  }
  return summary.filesIndexed > 0 || summary.filesRemoved > 0;
}

}  // namespace

IndexSummary runIndex(const Options& options) {
  const auto started = std::chrono::steady_clock::now();
  IndexSummary summary;
  const fs::path root = fs::absolute(fromUtf8(options.root)).lexically_normal();
  const fs::path dbPath = options.dbPath.empty() ? root / ".skelton" / "graph.db" : fromUtf8(options.dbPath);
  if (dbPath.has_parent_path()) fs::create_directories(dbPath.parent_path());
  summary.dbPath = toUtf8(dbPath);

  Database db(summary.dbPath);
  db.ensureSchema();
  std::vector<std::string> configFiles;
  const auto files = walkProject(root, IgnoreRules::load(root, options.excludeTests), &configFiles);
  const ModuleConfig moduleConfig = loadModuleConfig(root, configFiles);
  summary.filesScanned = static_cast<std::int64_t>(files.size());
  Progress progress(options.progress);
  progress.report("scan", files.size(), files.size());

  // Read the stored state inside the write transaction: a second indexer cannot interleave.
  Transaction tx(db);
  const auto stored = loadStoredFiles(db);
  std::unordered_set<std::string> present;
  // A newer extractor finds different things in the same files: re-read them all once.
  const bool reparseAll = readMeta(db, "extractor_version") != std::to_string(kExtractorVersion);
  std::vector<Job> jobs = planJobs(files, stored, present, reparseAll, summary);
  runJobs(jobs, options.threads, progress);
  const std::int64_t now = unixNow();
  progress.report("save", 0, 1);
  // A new tsconfig/package.json can send any import elsewhere: all links are redone.
  const bool configChanged = readMeta(db, "module_config") != moduleConfig.fingerprint;
  const ChangePlan plan = planLinkUpdate(db, jobs, stored, present, reparseAll || configChanged);
  // Links only change when files or the module configuration do: skip them on a no-op run.
  if (applyJobs(db, jobs, stored, present, now, summary) || configChanged) {
    progress.report("links", 0, 1);
    if (plan.snapshot) updateLinks(db, *plan.snapshot, plan.changedPaths, moduleConfig);
    else resolveEdges(db, moduleConfig);
  }
  writeMeta(db, toUtf8(root), options.excludeTests, now, moduleConfig.fingerprint);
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
