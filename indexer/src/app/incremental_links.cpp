#include "app/incremental_links.h"

#include <map>

#include "resolve/module_resolver.h"

namespace skelton {

namespace {

constexpr int kMaxReExportDepth = 8;  // beyond the resolver's own limit on re-export chains
constexpr std::size_t kFullPassShare = 4;  // more than 1 file in 4 affected: a full pass
constexpr std::size_t kSmallProject = 200;  // below, either way is instant: stay incremental

// name -> how the changed files declare it (kind, qualified name, exported, in order). A name
// whose description is the same before and after resolves the same way: lookups by name only
// differ for names whose description changed.
void describeSymbols(Database& db, std::int64_t fileId, std::map<std::string, std::string>& symbols) {
  Statement q = db.prepare(
      "SELECT n.name, n.kind, n.qualified_name, n.exported, f.path FROM nodes n JOIN files f ON f.id = n.file_id"
      " WHERE n.file_id = ? AND n.kind <> 'file' ORDER BY n.id");
  q.bind(1, fileId);
  while (q.step()) {
    symbols[q.columnText(0)] += q.columnText(4) + "|" + q.columnText(1) + "|" + q.columnText(2) + "|" +
                                std::to_string(q.columnInt(3)) + "\n";
  }
}

// Files with a link into `fileId`: rewriting a file gives its symbols new ids, so these
// links were dropped with the old symbols and must be found again.
void addFilesPointingInto(Database& db, std::int64_t fileId, std::unordered_set<std::int64_t>& files) {
  Statement q = db.prepare(
      "SELECT DISTINCT s.file_id FROM nodes t JOIN edges e ON e.target_id = t.id AND e.kind <> 'contains'"
      " JOIN nodes s ON s.id = e.source_id WHERE t.file_id = ?");
  q.bind(1, fileId);
  while (q.step()) files.insert(q.columnInt(0));
}

// Files importing `start`, then files importing those that re-export, and so on.
std::unordered_set<std::int64_t> importersOf(Database& db, const std::vector<std::int64_t>& start) {
  Statement importers = db.prepare(
      "SELECT DISTINCT s.file_id FROM nodes t JOIN edges e ON e.target_id = t.id AND e.kind = 'imports'"
      " JOIN nodes s ON s.id = e.source_id WHERE t.file_id = ? AND t.kind = 'file'");
  Statement reExports = db.prepare("SELECT 1 FROM bindings WHERE file_id = ? AND re_export = 1 LIMIT 1");
  std::unordered_set<std::int64_t> found;
  std::vector<std::int64_t> frontier = start;
  for (int depth = 0; depth < kMaxReExportDepth && !frontier.empty(); ++depth) {
    std::vector<std::int64_t> next;
    for (const std::int64_t file : frontier) {
      importers.bind(1, file);
      while (importers.step()) {
        const std::int64_t importer = importers.columnInt(0);
        if (!found.insert(importer).second) continue;
        reExports.bind(1, importer);
        if (reExports.step()) next.push_back(importer);  // what it re-exports reaches its importers
        reExports.reset();
      }
      importers.reset();
    }
    frontier = std::move(next);
  }
  return found;
}

// Go: the files of a folder share their names and their types' methods, so a change in one
// can change how the others resolve.
void addFolderSiblings(Database& db, const std::string& path, std::unordered_set<std::int64_t>& files) {
  if (!sharesFolderScope(path)) return;
  const std::string folder(folderOf(path));
  Statement q = db.prepare("SELECT id, path FROM files WHERE path LIKE ? ESCAPE '\\'");
  std::string pattern;
  for (const char c : folder) {
    if (c == '%' || c == '_' || c == '\\') pattern.push_back('\\');
    pattern.push_back(c);
  }
  q.bind(1, folder.empty() ? std::string("%") : pattern + "/%");
  while (q.step()) {
    const std::string sibling = q.columnText(1);
    if (sharesFolderScope(sibling) && folderOf(sibling) == folder) files.insert(q.columnInt(0));
  }
}

std::int64_t countFiles(Database& db) {
  Statement q = db.prepare("SELECT COUNT(*) FROM files");
  return q.step() ? q.columnInt(0) : 0;
}

}  // namespace

LinkSnapshot snapshotLinks(Database& db, const std::vector<std::int64_t>& changedFileIds) {
  LinkSnapshot s;
  for (const std::int64_t id : changedFileIds) {
    describeSymbols(db, id, s.symbols);
    addFilesPointingInto(db, id, s.dependents);
  }
  for (const std::int64_t id : importersOf(db, changedFileIds)) s.dependents.insert(id);
  s.inheritance = inheritanceInDatabase(db);
  return s;
}

void updateLinks(Database& db, const LinkSnapshot& before, const std::vector<std::string>& changedPaths,
                 const ModuleConfig& config) {
  std::unordered_set<std::int64_t> affected = before.dependents;  // ids of unchanged files: stable
  std::map<std::string, std::string> symbols;
  {
    Statement byPath = db.prepare("SELECT id FROM files WHERE path = ?");
    for (const auto& path : changedPaths) {
      byPath.bind(1, path);
      if (byPath.step()) {
        const std::int64_t id = byPath.columnInt(0);
        affected.insert(id);
        describeSymbols(db, id, symbols);
        addFolderSiblings(db, path, affected);
      }
      byPath.reset();
    }
  }
  std::vector<std::string> names;  // declared differently now
  for (const auto& [name, text] : symbols) {
    const auto it = before.symbols.find(name);
    if (it == before.symbols.end() || it->second != text) names.push_back(name);
  }
  for (const auto& [name, text] : before.symbols) {
    if (!symbols.count(name)) names.push_back(name);
  }
  {
    Statement byName = db.prepare("SELECT DISTINCT file_id FROM refs WHERE name = ?");
    for (const auto& name : names) {
      byName.bind(1, name);
      while (byName.step()) affected.insert(byName.columnInt(0));
      byName.reset();
    }
  }
  const auto total = static_cast<std::size_t>(countFiles(db));
  if (total > kSmallProject && affected.size() * kFullPassShare > total) {
    resolveEdges(db, config);
    return;
  }
  db.exec("CREATE TEMP TABLE IF NOT EXISTS affected_files(id INTEGER PRIMARY KEY)");
  db.exec("DELETE FROM temp.affected_files");
  {
    Statement insert = db.prepare("INSERT INTO temp.affected_files(id) VALUES (?)");
    for (const std::int64_t id : affected) insert.bind(1, id).run();
  }
  if (!resolveEdgesOf(db, before.inheritance, config)) resolveEdges(db, config);
  db.exec("DELETE FROM temp.affected_files");
}

}  // namespace skelton
