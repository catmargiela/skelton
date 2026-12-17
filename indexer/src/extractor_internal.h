// Helpers shared by extractor.cpp and extractor_imports.cpp. Not part of the public API.
#pragma once

#include <string>
#include <string_view>

#include <tree_sitter/api.h>

#include "extractor.h"

namespace skelton::detail {

// Everything a handler needs while walking one file.
struct WalkContext {
  std::string_view source;
  FileExtract& out;
  std::vector<std::string> namedExports;  // names listed in `export { a, b }`
  std::string defaultExportName;          // name in `export default a`
};

// Null-safe: ts_node_type() crashes on a null node (a missing field, a JSX fragment's absent name…).
inline std::string_view nodeType(TSNode n) { return ts_node_is_null(n) ? std::string_view() : ts_node_type(n); }
// Null-safe child count: tree-sitter crashes on a null node (an optional field left out).
inline uint32_t namedCount(TSNode n) { return ts_node_is_null(n) ? 0 : ts_node_named_child_count(n); }
inline TSNode namedChild(TSNode n, uint32_t i) { return i < namedCount(n) ? ts_node_named_child(n, i) : TSNode{}; }
inline int startLine(TSNode n) { return static_cast<int>(ts_node_start_point(n).row) + 1; }
inline int endLine(TSNode n) { return static_cast<int>(ts_node_end_point(n).row) + 1; }

inline std::string_view nodeText(TSNode n, std::string_view source) {
  if (ts_node_is_null(n)) return {};
  const uint32_t start = ts_node_start_byte(n), end = ts_node_end_byte(n);
  if (start >= source.size() || end > source.size() || end < start) return {};
  return source.substr(start, end - start);
}

inline TSNode field(TSNode n, const char* name) {
  return ts_node_child_by_field_name(n, name, static_cast<uint32_t>(std::char_traits<char>::length(name)));
}

// String literal content without its quotes ("./x" -> ./x).
std::string stringLiteralValue(TSNode n, std::string_view source);

// Records import_statement / export ... from / require() / import() into ctx.out.
void handleImportStatement(TSNode node, WalkContext& ctx);
void handleExportStatement(TSNode node, WalkContext& ctx);  // only the parts that are not declarations
bool handleRequireOrDynamicImport(TSNode callNode, WalkContext& ctx);

// Adds call / new / render references made from symbol `source`.
void handleCall(TSNode node, int source, WalkContext& ctx);
void handleNew(TSNode node, int source, WalkContext& ctx);
void handleJsxElement(TSNode node, int source, WalkContext& ctx);
// extends / implements of a class or interface declaration.
void handleHeritage(TSNode declaration, int source, WalkContext& ctx);

}  // namespace skelton::detail
