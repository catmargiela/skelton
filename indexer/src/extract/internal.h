// Null-safe tree-sitter helpers shared by every language extractor. Not part of the public API.
#pragma once

#include <string>
#include <string_view>

#include <tree_sitter/api.h>

#include "extract/extractor.h"

namespace skelton::detail {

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

}  // namespace skelton::detail
