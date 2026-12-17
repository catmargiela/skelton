// In-memory view of the graph used while resolving references. Internal to resolver.cpp.
#pragma once

#include <cstdint>
#include <map>
#include <string>
#include <tuple>
#include <unordered_map>
#include <vector>

#include "store/database.h"

namespace skelton::detail {

struct NodeRow {
  std::int64_t fileId = 0;
  std::int64_t parentId = 0;  // 0 for file nodes
  std::string kind;
  std::string name;
  int exported = 0;
  std::string qualifiedName;
};

struct BindingRow {
  std::string localName, importedName, specifier;
  bool reExport = false;
};

struct RefRow {
  std::int64_t fileId = 0, sourceId = 0;
  std::string kind, name, objectName;
  int line = 0;
};

struct ImportRow {
  std::int64_t fileId = 0;
  std::string specifier;
  int line = 0;
};

using Scope = std::unordered_map<std::string, std::int64_t>;  // name -> node id

struct GraphData {
  std::unordered_map<std::int64_t, NodeRow> nodes;
  std::vector<std::int64_t> nodeOrder;                         // node ids, ascending
  std::unordered_map<std::int64_t, std::string> filePaths;     // file id -> path
  std::unordered_map<std::int64_t, std::int64_t> fileNodes;    // file id -> its "file" node
  std::unordered_map<std::int64_t, Scope> topLevel;            // file id -> top-level symbols
  std::unordered_map<std::int64_t, Scope> members;             // class id -> methods
  std::unordered_map<std::string, std::vector<std::int64_t>> byName;  // every symbol, project-wide
  std::unordered_map<std::int64_t, std::vector<BindingRow>> bindings;  // file id -> bindings
  std::unordered_map<std::string, Scope> namespaces;            // "com.acme.util" -> its types (all files)
  std::unordered_map<std::int64_t, std::vector<std::string>> fileNamespaces;  // file id -> namespaces it declares
  std::vector<std::int64_t> detachedMethods;  // methods declared outside their type (Go: "Server.Start")
  std::vector<RefRow> refs;
  std::vector<ImportRow> imports;
};

// Everything, or (affectedOnly) every file's symbols and bindings but only the references and
// imports of the files listed in temp.affected_files, plus inheritance and `new` references of
// all files, which the others need (base classes, instances).
GraphData loadGraphData(Database& db, bool affectedOnly = false);

// Edges being built: (source, target, kind) -> best confidence and first line.
struct EdgeValue {
  bool inferred = false;
  int line = 0;
};
using EdgeKey = std::tuple<std::int64_t, std::int64_t, std::string>;
using EdgeMap = std::map<EdgeKey, EdgeValue>;

void addEdge(EdgeMap& edges, std::int64_t source, std::int64_t target, const std::string& kind, bool inferred,
             int line);

}  // namespace skelton::detail
