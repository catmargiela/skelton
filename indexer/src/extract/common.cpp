#include "extract/languages.h"

#include <vector>

#include "util/text_utils.h"

namespace skelton::detail {

namespace {

constexpr std::size_t kMaxSignatureBytes = 200;
constexpr std::size_t kMaxDocBytes = 300;

std::string stripCommentMarkers(std::string_view text) {
  std::string out;
  bool lineStart = true;
  for (std::size_t i = 0; i < text.size(); ++i) {
    const char c = text[i];
    if (c == '\n') {
      lineStart = true;
      out.push_back(' ');
      continue;
    }
    if (lineStart && (c == ' ' || c == '\t' || c == '/' || c == '*' || c == '#' || c == '!')) continue;
    lineStart = false;
    if (c == '*' && i + 1 < text.size() && text[i + 1] == '/') break;
    out.push_back(c);
  }
  return out;
}

bool isComment(std::string_view type) {
  return type == "comment" || type == "line_comment" || type == "block_comment" || type == "documentation_comment" ||
         type == "multiline_comment";
}

// "<summary>Adds.</summary>" -> "Adds."; <see cref="X"/> keeps nothing.
std::string withoutXmlTags(std::string_view text) {
  std::string out;
  bool inTag = false;
  for (const char c : text) {
    if (c == '<') inTag = true;
    if (!inTag) out.push_back(c);
    if (c == '>') {
      inTag = false;
      out.push_back(' ');
    }
  }
  return out;
}

}  // namespace

std::string commentsAbove(TSNode decl, std::string_view source) {
  std::vector<std::string_view> parts;
  bool xmlDoc = false;  // C# /// <summary>…</summary>
  int expected = startLine(decl) - 1;
  TSNode first = ts_node_prev_named_sibling(decl);
  // Ruby: a class first in a module body; its comment is the body's previous sibling.
  if (ts_node_is_null(first) && !ts_node_is_null(ts_node_parent(decl))) first = ts_node_prev_named_sibling(ts_node_parent(decl));
  for (TSNode prev = first;; prev = ts_node_prev_named_sibling(prev)) {
    // Some grammars (Kotlin) put a comment written after the imports inside the import list.
    for (int depth = 0; depth < 3 && parts.empty() && !isComment(nodeType(prev)) && namedCount(prev) > 0; ++depth) {
      const TSNode last = ts_node_named_child(prev, namedCount(prev) - 1);
      if (endLine(last) < expected) break;
      prev = last;
    }
    const std::string_view type = nodeType(prev);
    if (!isComment(type)) break;
    // Rust's line comments include their newline: they end at column 0 of the next line.
    const TSPoint end = ts_node_end_point(prev);
    if (static_cast<int>(end.row) + (end.column == 0 ? 0 : 1) != expected) break;
    parts.insert(parts.begin(), nodeText(prev, source));
    xmlDoc = xmlDoc || type == "documentation_comment";
    expected = startLine(prev) - 1;
  }
  std::string joined;
  for (const auto part : parts) joined += stripCommentMarkers(part) + " ";
  if (xmlDoc) joined = withoutXmlTags(joined);
  return truncateUtf8(collapseWhitespace(joined), kMaxDocBytes);
}

std::string headerOf(TSNode decl, TSNode body, std::string_view source) {
  std::string_view text = nodeText(decl, source);
  if (!ts_node_is_null(body) && ts_node_start_byte(body) > ts_node_start_byte(decl)) {
    text = text.substr(0, ts_node_start_byte(body) - ts_node_start_byte(decl));
  }
  std::string sig = collapseWhitespace(stripComments(text));
  while (!sig.empty() && (sig.back() == '{' || sig.back() == ':' || sig.back() == ' ' || sig.back() == '=')) {
    sig.pop_back();
  }
  return truncateUtf8(sig, kMaxSignatureBytes);
}

int addSymbol(FileExtract& out, int parent, std::string kind, std::string_view name, TSNode decl,
              std::string signature, std::string doc, Exported exported, std::string qualifiedName) {
  Symbol s;
  s.parent = parent;
  s.kind = std::move(kind);
  s.name = std::string(name);
  if (qualifiedName.empty()) {
    qualifiedName = parent > 0 ? out.symbols[static_cast<std::size_t>(parent)].qualifiedName + "." + s.name : s.name;
  }
  s.qualifiedName = std::move(qualifiedName);
  s.signature = std::move(signature);
  s.doc = std::move(doc);
  s.startLine = startLine(decl);
  s.endLine = endLine(decl);
  s.exported = exported;
  out.symbols.push_back(std::move(s));
  return static_cast<int>(out.symbols.size()) - 1;
}

bool startsUppercase(std::string_view name) { return !name.empty() && name.front() >= 'A' && name.front() <= 'Z'; }

}  // namespace skelton::detail
