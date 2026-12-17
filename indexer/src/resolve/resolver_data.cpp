#include "resolve/resolver_data.h"

#include "resolve/module_resolver.h"

namespace skelton::detail {

namespace {

// Two types with one name in one namespace (a mistake, or a build variant): the one whose file
// path comes first wins, so the choice survives a file being analysed again (ids change).
void addToNamespace(GraphData& g, const std::string& ns, const std::string& name, std::int64_t id) {
  auto [it, added] = g.namespaces[ns].try_emplace(name, id);
  if (added) return;
  const std::string& current = g.filePaths.at(g.nodes.at(it->second).fileId);
  if (g.filePaths.at(g.nodes.at(id).fileId) < current) it->second = id;
}

}  // namespace

GraphData loadGraphData(Database& db, bool affectedOnly) {
  GraphData g;
  {
    Statement q = db.prepare("SELECT id, path FROM files");
    while (q.step()) g.filePaths[q.columnInt(0)] = q.columnText(1);
  }
  {
    Statement q =
        db.prepare("SELECT id, file_id, COALESCE(parent_id, 0), kind, name, exported, qualified_name FROM nodes"
                   " ORDER BY id");
    while (q.step()) {
      const std::int64_t id = q.columnInt(0);
      g.nodeOrder.push_back(id);
      NodeRow n{q.columnInt(1), q.columnInt(2), q.columnText(3), q.columnText(4), static_cast<int>(q.columnInt(5)),
                q.columnText(6)};
      if (n.kind == "file") {
        g.fileNodes[n.fileId] = id;
      } else {
        g.byName[n.name].push_back(id);
      }
      g.nodes.emplace(id, std::move(n));
    }
  }
  // Second pass: scopes need to know the kind of each parent. Walked in id (source) order so
  // that, between two symbols with the same name, the first declared always wins.
  for (const std::int64_t id : g.nodeOrder) {
    const NodeRow& n = g.nodes.at(id);
    if (n.kind == "namespace") g.fileNamespaces[n.fileId].push_back(n.qualifiedName);
    if (n.kind == "file" || n.parentId == 0) continue;
    const auto parent = g.nodes.find(n.parentId);
    if (parent == g.nodes.end()) continue;
    if (parent->second.kind == "file" && n.kind == "method") {
      g.detachedMethods.push_back(id);  // its type is found by the resolver, maybe in another file
    } else if (parent->second.kind == "file") {
      g.topLevel[n.fileId].try_emplace(n.name, id);
      if (n.kind != "namespace" && usesNamespaces(g.filePaths.at(n.fileId)) && !g.fileNamespaces.count(n.fileId)) {
        addToNamespace(g, "", n.name, id);  // a Java file without a package
      }
    } else if (parent->second.kind == "namespace") {
      g.topLevel[n.fileId].try_emplace(n.name, id);  // a type of the file, inside its package
      if (n.kind != "namespace") addToNamespace(g, parent->second.qualifiedName, n.name, id);
    } else if (parent->second.kind == "class") {
      g.members[n.parentId].try_emplace(n.name, id);
    }
  }
  {
    Statement q = db.prepare("SELECT file_id, local_name, imported_name, specifier, re_export FROM bindings");
    while (q.step()) {
      g.bindings[q.columnInt(0)].push_back({q.columnText(1), q.columnText(2), q.columnText(3), q.columnInt(4) != 0});
    }
  }
  {
    Statement q = db.prepare(
        affectedOnly
            ? "SELECT file_id, source_id, kind, name, object_name, line FROM ("
              " SELECT * FROM refs WHERE kind IN ('extends', 'implements', 'new')"
              " UNION ALL SELECT * FROM refs WHERE file_id IN (SELECT id FROM temp.affected_files)"
              " AND kind NOT IN ('extends', 'implements', 'new')) ORDER BY id"
            : "SELECT file_id, source_id, kind, name, object_name, line FROM refs ORDER BY id");
    while (q.step()) {
      g.refs.push_back({q.columnInt(0), q.columnInt(1), q.columnText(2), q.columnText(3), q.columnText(4),
                        static_cast<int>(q.columnInt(5))});
    }
  }
  {
    Statement q = db.prepare(affectedOnly ? "SELECT file_id, specifier, line FROM file_imports"
                                            " WHERE file_id IN (SELECT id FROM temp.affected_files) ORDER BY id"
                                          : "SELECT file_id, specifier, line FROM file_imports ORDER BY id");
    while (q.step()) g.imports.push_back({q.columnInt(0), q.columnText(1), static_cast<int>(q.columnInt(2))});
  }
  return g;
}

void addEdge(EdgeMap& edges, std::int64_t source, std::int64_t target, const std::string& kind, bool inferred,
             int line) {
  if (source == 0 || target == 0) return;
  auto [it, inserted] = edges.try_emplace(EdgeKey{source, target, kind}, EdgeValue{inferred, line});
  if (inserted) return;
  // Keep the strongest evidence: one EXTRACTED sighting beats any number of guesses.
  if (!inferred && it->second.inferred) it->second = EdgeValue{false, line};
  if (it->second.inferred == inferred && line < it->second.line) it->second.line = line;
}

}  // namespace skelton::detail
