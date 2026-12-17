// Go: functions, methods, types (struct -> class, interface), package-level var/const,
// imports and references. Conventions shared with the other languages:
// - a Capitalized name is exported;
// - a method is attached to its type by name ("Server.Start"): the type may be declared in
//   another file of the package, so the method's parent is the file and the resolver links it;
// - calls on the receiver (`s.start()` in `func (s *Server) …`) have the object "this";
// - `T{…}` is an instantiation of T; an embedded struct field is "extends".
#include "extractor_languages.h"

#include <vector>

#include "text_utils.h"

namespace skelton::detail {

namespace {

Exported exportedIf(std::string_view name) { return startsUppercase(name) ? Exported::Named : Exported::No; }

// Name of the type behind *T, T[K], pkg.T (with its package in `package`).
std::string typeName(TSNode type, std::string_view source, std::string* package = nullptr) {
  const std::string_view kind = nodeType(type);
  if (kind == "type_identifier") return std::string(nodeText(type, source));
  if (kind == "pointer_type") return typeName(ts_node_named_child(type, 0), source, package);
  if (kind == "generic_type") return typeName(field(type, "type"), source, package);
  if (kind == "qualified_type") {
    if (package) *package = std::string(nodeText(field(type, "package"), source));
    return std::string(nodeText(field(type, "name"), source));
  }
  return {};
}

// The package name an import path is used under: ".../yaml.v3" -> yaml, ".../go-sqlite3" -> sqlite3,
// ".../api/v2" -> api.
std::string defaultPackageName(std::string_view path) {
  std::vector<std::string_view> parts;
  std::size_t start = 0;
  while (start <= path.size()) {
    const auto end = path.find('/', start);
    parts.push_back(path.substr(start, end == std::string_view::npos ? std::string_view::npos : end - start));
    if (end == std::string_view::npos) break;
    start = end + 1;
  }
  std::string_view last = parts.back();
  const bool isVersion = last.size() >= 2 && last[0] == 'v' && last.find_first_not_of("0123456789", 1) == std::string_view::npos;
  if (isVersion && parts.size() > 1) last = parts[parts.size() - 2];
  if (const auto dot = last.find(".v"); dot != std::string_view::npos) last = last.substr(0, dot);
  if (startsWith(last, "go-")) last.remove_prefix(3);
  std::string name(last);
  std::erase(name, '-');
  return name;
}

std::string unquote(std::string_view text) {
  if (text.size() >= 2) return std::string(text.substr(1, text.size() - 2));
  return std::string(text);
}

class GoWalker {
 public:
  GoWalker(std::string_view source, FileExtract& out) : src_(source), out_(out) {}

  void run(TSNode root) {
    for (uint32_t i = 0; i < ts_node_named_child_count(root); ++i) topLevel(ts_node_named_child(root, i));
  }

 private:
  std::string_view src_;
  FileExtract& out_;
  std::string receiver_;  // receiver variable of the method being walked

  void topLevel(TSNode n) {
    const std::string_view type = nodeType(n);
    if (type == "function_declaration") {
      const std::string_view name = nodeText(field(n, "name"), src_);
      const TSNode body = field(n, "body");
      const int index = addSymbol(out_, 0, "function", name, n, headerOf(n, body, src_), commentsAbove(n, src_),
                                  exportedIf(name));
      walkBody(body, index);
    } else if (type == "method_declaration") {
      method(n);
    } else if (type == "type_declaration") {
      for (uint32_t i = 0; i < ts_node_named_child_count(n); ++i) typeSpec(ts_node_named_child(n, i), n);
    } else if (type == "var_declaration" || type == "const_declaration") {
      variables(n);
    } else if (type == "import_declaration") {
      imports(n);
    }
  }

  void method(TSNode n) {
    const TSNode receiverList = field(n, "receiver");
    TSNode receiver = ts_node_named_child_count(receiverList) > 0 ? ts_node_named_child(receiverList, 0) : TSNode{};
    const std::string owner = ts_node_is_null(receiver) ? "" : typeName(field(receiver, "type"), src_);
    const std::string_view name = nodeText(field(n, "name"), src_);
    const TSNode body = field(n, "body");
    const int index = addSymbol(out_, 0, "method", name, n, headerOf(n, body, src_), commentsAbove(n, src_),
                                Exported::No, owner.empty() ? std::string(name) : owner + "." + std::string(name));
    receiver_ = ts_node_is_null(receiver) ? "" : std::string(nodeText(field(receiver, "name"), src_));
    walkBody(body, index);
    receiver_.clear();
  }

  void typeSpec(TSNode spec, TSNode declaration) {
    if (nodeType(spec) != "type_spec" && nodeType(spec) != "type_alias") return;
    const std::string_view name = nodeText(field(spec, "name"), src_);
    const TSNode type = field(spec, "type");
    const std::string_view shape = nodeType(type);
    const std::string kind = shape == "struct_type" ? "class" : shape == "interface_type" ? "interface" : "type";
    // A lone `type X struct` is documented above `type`; a grouped one above its own line.
    const TSNode anchor = ts_node_named_child_count(declaration) == 1 ? declaration : spec;
    const TSNode body = kind == "type" ? TSNode{} : type;
    const int index = addSymbol(out_, 0, kind, name, anchor, headerOf(spec, body, src_), commentsAbove(anchor, src_),
                                exportedIf(name));
    if (kind == "class") embedded(type, index, "field_declaration");
    if (kind == "interface") embedded(type, index, "type_elem");
  }

  // struct { Base; *pkg.Other } and interface { io.Reader }: what the type is built on.
  void embedded(TSNode type, int index, std::string_view itemType) {
    std::vector<TSNode> stack{type};
    while (!stack.empty()) {
      const TSNode n = stack.back();
      stack.pop_back();
      if (nodeType(n) == itemType) {
        const bool isEmbedding = itemType == "type_elem" || ts_node_is_null(field(n, "name"));
        const TSNode target = itemType == "type_elem" ? ts_node_named_child(n, 0) : field(n, "type");
        std::string package;
        const std::string name = isEmbedding ? typeName(target, src_, &package) : "";
        if (!name.empty()) {
          Reference r;
          r.source = index;
          r.kind = "extends";
          r.name = name;
          r.objectName = package;
          r.line = startLine(n);
          out_.refs.push_back(std::move(r));
        }
        continue;
      }
      for (uint32_t i = ts_node_named_child_count(n); i-- > 0;) stack.push_back(ts_node_named_child(n, i));
    }
  }

  void variables(TSNode declaration) {
    std::vector<TSNode> stack{declaration};
    while (!stack.empty()) {
      const TSNode n = stack.back();
      stack.pop_back();
      if (nodeType(n) == "var_spec" || nodeType(n) == "const_spec") {
        const TSNode anchor = ts_node_named_child_count(declaration) == 1 ? declaration : n;
        for (uint32_t i = 0; i < ts_node_named_child_count(n); ++i) {
          const TSNode child = ts_node_named_child(n, i);
          if (nodeType(child) != "identifier" || nodeText(child, src_) == "_") continue;
          const std::string_view name = nodeText(child, src_);
          const int index = addSymbol(out_, 0, "variable", name, n, headerOf(n, field(n, "value"), src_),
                                      commentsAbove(anchor, src_), exportedIf(name));
          walkBody(field(n, "value"), index);
        }
        continue;
      }
      for (uint32_t i = ts_node_named_child_count(n); i-- > 0;) stack.push_back(ts_node_named_child(n, i));
    }
  }

  void imports(TSNode declaration) {
    std::vector<TSNode> stack{declaration};
    while (!stack.empty()) {
      const TSNode n = stack.back();
      stack.pop_back();
      if (nodeType(n) != "import_spec") {
        for (uint32_t i = ts_node_named_child_count(n); i-- > 0;) stack.push_back(ts_node_named_child(n, i));
        continue;
      }
      const std::string path = unquote(nodeText(field(n, "path"), src_));
      const int line = startLine(n);
      out_.imports.push_back({path, line});
      const TSNode alias = field(n, "name");
      const std::string_view aliasType = nodeType(alias);
      if (aliasType == "blank_identifier") continue;  // import _ "driver": side effects only
      const std::string local = aliasType == "dot"                  ? "*"
                                : aliasType == "package_identifier" ? std::string(nodeText(alias, src_))
                                                                    : defaultPackageName(path);
      out_.bindings.push_back({local, "*", path, false, line});
    }
  }

  void walkBody(TSNode body, int source) {
    if (ts_node_is_null(body)) return;
    std::vector<TSNode> stack{body};
    while (!stack.empty()) {
      const TSNode n = stack.back();
      stack.pop_back();
      const std::string_view type = nodeType(n);
      if (type == "call_expression") call(n, source);
      if (type == "composite_literal") literal(n, source);
      if (type == "comment") continue;
      for (uint32_t i = ts_node_named_child_count(n); i-- > 0;) stack.push_back(ts_node_named_child(n, i));
    }
  }

  void call(TSNode n, int source) {
    const TSNode fn = field(n, "function");
    Reference r;
    r.source = source;
    r.kind = "call";
    r.line = startLine(n);
    if (nodeType(fn) == "identifier") {
      r.name = std::string(nodeText(fn, src_));
    } else if (nodeType(fn) == "selector_expression") {
      r.name = std::string(nodeText(field(fn, "field"), src_));
      const TSNode operand = field(fn, "operand");
      r.objectName = nodeType(operand) == "identifier" ? std::string(nodeText(operand, src_)) : "?";
      if (!receiver_.empty() && r.objectName == receiver_) r.objectName = "this";
    } else {
      return;
    }
    out_.refs.push_back(std::move(r));
  }

  void literal(TSNode n, int source) {
    std::string package;
    const std::string name = typeName(field(n, "type"), src_, &package);
    if (name.empty()) return;
    out_.refs.push_back({source, "new", name, package, startLine(n)});
  }
};

}  // namespace

void extractGo(TSNode root, std::string_view source, FileExtract& out) { GoWalker(source, out).run(root); }

}  // namespace skelton::detail
