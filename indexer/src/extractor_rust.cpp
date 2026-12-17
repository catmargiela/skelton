// Rust: functions, structs (class), enums, traits (interface), impl methods, consts/statics,
// `use` imports and `mod` declarations, calls and struct literals. Conventions:
// - an item with any `pub…` is exported; `pub use` is a re-export;
// - a method of `impl Type` is declared as "Type.name" at file level: the resolver attaches it to
//   Type, which may be declared in another module;
// - `self.f()` and `Self::f()` have the object "this"; `Type::f()` has the object "Type";
// - `use a::b::C` binds C from module "a::b" ("crate::", "self::", "super::" included).
#include "extractor_languages.h"

#include <vector>

#include "text_utils.h"

namespace skelton::detail {

namespace {

bool hasVisibility(TSNode item) {
  for (uint32_t i = 0; i < namedCount(item); ++i) {
    if (nodeType(ts_node_named_child(item, i)) == "visibility_modifier") return true;
  }
  return false;
}

std::string lastSegment(std::string_view path) {
  const auto at = path.rfind("::");
  return std::string(at == std::string_view::npos ? path : path.substr(at + 2));
}

// Name of the type behind Foo, Foo<T>, a::Foo, &Foo.
std::string typeName(TSNode type, std::string_view source) {
  const std::string_view kind = nodeType(type);
  if (kind == "type_identifier" || kind == "identifier") return std::string(nodeText(type, source));
  if (kind == "generic_type") return typeName(field(type, "type"), source);
  if (kind == "scoped_type_identifier") return std::string(nodeText(field(type, "name"), source));
  if (kind == "reference_type") return typeName(field(type, "type"), source);
  return {};
}

class RustWalker {
 public:
  RustWalker(std::string_view source, FileExtract& out) : src_(source), out_(out) {}

  void run(TSNode root) { items(root, 0); }

 private:
  std::string_view src_;
  FileExtract& out_;

  Exported visibility(TSNode item) const { return hasVisibility(item) ? Exported::Named : Exported::No; }

  int add(int parent, std::string kind, TSNode item, TSNode body, std::string qualifiedName = {}) {
    const std::string_view name = nodeText(field(item, "name"), src_);
    return addSymbol(out_, parent, std::move(kind), name, item, headerOf(item, body, src_), commentsAbove(item, src_),
                     parent == 0 ? visibility(item) : Exported::No, std::move(qualifiedName));
  }

  void items(TSNode container, int parent) {
    if (ts_node_is_null(container)) return;
    for (uint32_t i = 0; i < namedCount(container); ++i) item(ts_node_named_child(container, i), parent);
  }

  void item(TSNode n, int parent) {
    const std::string_view type = nodeType(n);
    if (type == "function_item") {
      walkBody(field(n, "body"), add(parent, parent == 0 ? "function" : "method", n, field(n, "body")));
    } else if (type == "function_signature_item") {
      add(parent, "method", n, TSNode{});
    } else if (type == "struct_item" || type == "union_item") {
      add(parent, "class", n, field(n, "body"));
    } else if (type == "enum_item") {
      add(parent, "enum", n, field(n, "body"));
    } else if (type == "trait_item") {
      const int index = add(parent, "interface", n, field(n, "body"));
      bounds(field(n, "bounds"), index);
      items(field(n, "body"), index);
    } else if (type == "type_item") {
      add(parent, "type", n, field(n, "type"));
    } else if (type == "const_item" || type == "static_item") {
      walkBody(field(n, "value"), add(parent, "variable", n, field(n, "value")));
    } else if (type == "impl_item") {
      impl(n);
    } else if (type == "mod_item") {
      const TSNode body = field(n, "body");
      if (ts_node_is_null(body)) {  // mod foo; -> foo.rs / foo/mod.rs
        out_.imports.push_back({"self::" + std::string(nodeText(field(n, "name"), src_)), startLine(n)});
      } else {
        items(body, 0);  // inline module: its items are listed with the file's
      }
    } else if (type == "use_declaration") {
      if (!ts_node_is_null(field(n, "argument"))) use(field(n, "argument"), "", hasVisibility(n), startLine(n));
    }
  }

  // impl Type { fn f() } / impl Trait for Type { … }
  void impl(TSNode n) {
    const std::string owner = typeName(field(n, "type"), src_);
    const TSNode body = field(n, "body");
    const TSNode trait = field(n, "trait");
    if (!ts_node_is_null(trait) && !owner.empty()) {
      for (std::size_t i = 1; i < out_.symbols.size(); ++i) {  // only when Type is in this file
        if (out_.symbols[i].parent != 0 || out_.symbols[i].name != owner) continue;
        out_.refs.push_back({static_cast<int>(i), "implements", typeName(trait, src_), "", startLine(n)});
        break;
      }
    }
    for (uint32_t i = 0; !ts_node_is_null(body) && i < namedCount(body); ++i) {
      const TSNode f = ts_node_named_child(body, i);
      if (nodeType(f) != "function_item") continue;
      const std::string name(nodeText(field(f, "name"), src_));
      walkBody(field(f, "body"), add(0, "method", f, field(f, "body"), owner.empty() ? name : owner + "." + name));
    }
  }

  void bounds(TSNode list, int index) {
    if (ts_node_is_null(list)) return;
    for (uint32_t i = 0; i < namedCount(list); ++i) {
      const std::string name = typeName(ts_node_named_child(list, i), src_);
      if (!name.empty()) out_.refs.push_back({index, "extends", name, "", startLine(list)});
    }
  }

  void bind(std::string local, std::string imported, std::string module, bool reExport, int line) {
    out_.imports.push_back({module, line});
    if (imported != "*") out_.imports.push_back({module + "::" + imported, line});  // maybe a module
    out_.bindings.push_back({std::move(local), std::move(imported), std::move(module), reExport, line});
  }

  static std::string join(const std::string& prefix, std::string_view path) {
    return prefix.empty() ? std::string(path) : prefix + "::" + std::string(path);
  }

  void bindPath(const std::string& path, std::string local, bool reExport, int line) {
    const auto at = path.rfind("::");
    if (at == std::string::npos) return;  // `use foo;`: an extern crate, nothing to resolve
    const std::string module = path.substr(0, at), name = path.substr(at + 2);
    if (name == "self") {  // use a::b::{self} binds b
      const std::string parent = module.rfind("::") == std::string::npos ? "" : module.substr(0, module.rfind("::"));
      if (!parent.empty()) bind(local.empty() ? lastSegment(module) : local, lastSegment(module), parent, reExport, line);
      return;
    }
    bind(local.empty() ? name : local, name, module, reExport, line);
  }

  void use(TSNode n, const std::string& prefix, bool reExport, int line) {
    const std::string_view type = nodeType(n);
    if (type == "identifier" || type == "scoped_identifier" || type == "self" || type == "crate" || type == "super") {
      bindPath(join(prefix, nodeText(n, src_)), "", reExport, line);
    } else if (type == "use_as_clause") {
      bindPath(join(prefix, nodeText(field(n, "path"), src_)), std::string(nodeText(field(n, "alias"), src_)), reExport,
               line);
    } else if (type == "scoped_use_list") {
      const TSNode path = field(n, "path");
      if (ts_node_is_null(field(n, "list"))) return;
      use(field(n, "list"), ts_node_is_null(path) ? prefix : join(prefix, nodeText(path, src_)), reExport, line);
    } else if (type == "use_list") {
      for (uint32_t i = 0; i < namedCount(n); ++i) use(ts_node_named_child(n, i), prefix, reExport, line);
    } else if (type == "use_wildcard") {
      const TSNode path = ts_node_named_child(n, 0);
      const std::string module = ts_node_is_null(path) ? prefix : join(prefix, nodeText(path, src_));
      out_.imports.push_back({module, line});
      out_.bindings.push_back({"*", "*", module, reExport, line});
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
      if (type == "struct_expression") literal(n, source);
      if (type == "line_comment" || type == "block_comment" || type == "function_item") continue;
      for (uint32_t i = namedCount(n); i-- > 0;) stack.push_back(ts_node_named_child(n, i));
    }
  }

  // "Self" and "self" are the enclosing type; a path keeps its last module or type.
  std::string objectOf(TSNode path) const {
    const std::string_view text = nodeText(path, src_);
    if (text == "self" || text == "Self") return "this";
    if (nodeType(path) == "identifier" || nodeType(path) == "type_identifier") return std::string(text);
    if (nodeType(path) == "scoped_identifier") return lastSegment(text);
    if (nodeType(path) == "generic_type") return typeName(path, src_);
    return "?";
  }

  void call(TSNode n, int source) {
    const TSNode fn = field(n, "function");
    const std::string_view type = nodeType(fn);
    Reference r{source, "call", "", "", startLine(n)};
    if (type == "identifier") {
      r.name = std::string(nodeText(fn, src_));
    } else if (type == "scoped_identifier") {
      r.name = std::string(nodeText(field(fn, "name"), src_));
      const TSNode path = field(fn, "path");
      r.objectName = ts_node_is_null(path) ? "?" : objectOf(path);
    } else if (type == "field_expression") {
      r.name = std::string(nodeText(field(fn, "field"), src_));
      r.objectName = objectOf(field(fn, "value"));
    } else {
      return;
    }
    out_.refs.push_back(std::move(r));
  }

  void literal(TSNode n, int source) {
    const TSNode name = field(n, "name");
    if (nodeType(name) == "type_identifier") {
      const std::string text(nodeText(name, src_));
      if (text != "Self") out_.refs.push_back({source, "new", text, "", startLine(n)});
    } else if (nodeType(name) == "scoped_type_identifier") {
      out_.refs.push_back({source, "new", std::string(nodeText(field(name, "name"), src_)),
                           objectOf(field(name, "path")), startLine(n)});
    }
  }
};

}  // namespace

void extractRust(TSNode root, std::string_view source, FileExtract& out) { RustWalker(source, out).run(root); }

}  // namespace skelton::detail
