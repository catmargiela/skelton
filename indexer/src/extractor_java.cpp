// Java: the package (a "namespace" symbol holding the file's types), classes, interfaces, enums,
// records, methods and constructors, imports, calls and `new`. Conventions:
// - `public` is exported;
// - a call without an object (`save()`) is a call on "this", like `this.save()`;
// - `import a.b.C` binds C from namespace "a.b"; `import a.b.*` brings every type of "a.b";
// - `x.run()` where x is a field, parameter or local of declared type T is recorded as `T.run()`;
// - qualified names leave the package out ("Gson.toJson"); the package is the parent symbol.
#include "extractor_languages.h"

#include <unordered_map>
#include <vector>

#include "text_utils.h"

namespace skelton::detail {

namespace {

// Name of the type behind C, a.b.C, C<T>, C[].
std::string javaTypeName(TSNode type, std::string_view source) {
  const std::string_view kind = nodeType(type);
  if (kind == "type_identifier" || kind == "identifier") return std::string(nodeText(type, source));
  if (kind == "scoped_type_identifier") {
    for (uint32_t i = namedCount(type); i-- > 0;) {
      const TSNode child = ts_node_named_child(type, i);
      if (nodeType(child) == "type_identifier") return std::string(nodeText(child, source));
    }
    return {};
  }
  if (kind == "generic_type" || kind == "array_type") return javaTypeName(ts_node_named_child(type, 0), source);
  return {};
}

bool isPublic(TSNode declaration, std::string_view source) {
  for (uint32_t i = 0; i < namedCount(declaration); ++i) {
    const TSNode child = ts_node_named_child(declaration, i);
    if (nodeType(child) != "modifiers") continue;
    const std::string_view text = nodeText(child, source);
    return text.find("public") != std::string_view::npos;
  }
  return false;
}

class JavaWalker {
 public:
  JavaWalker(std::string_view source, FileExtract& out) : src_(source), out_(out) {}

  void run(TSNode root) {
    int parent = 0;
    for (uint32_t i = 0; i < namedCount(root); ++i) {
      const TSNode n = ts_node_named_child(root, i);
      const std::string_view type = nodeType(n);
      if (type == "package_declaration") {
        const TSNode name = ts_node_named_child(n, namedCount(n) - 1);
        parent = namespace_ = addSymbol(out_, 0, "namespace", nodeText(name, src_), n, collapseWhitespace(nodeText(n, src_)), "",
                           Exported::Named);
        out_.symbols.back().endLine = out_.symbols[0].endLine;  // the package spans the file
      } else if (type == "import_declaration") {
        import(n);
      } else {
        declaration(n, parent);
      }
    }
  }

 private:
  std::string_view src_;
  FileExtract& out_;
  int namespace_ = -1;
  std::vector<std::unordered_map<std::string, std::string>> types_;  // variable -> declared type, by scope

  // Declared variables of a node: `T a = …, b;`, `T a` (parameter), fields.
  void declare(TSNode n) {
    const std::string_view type = nodeType(n);
    if (type != "local_variable_declaration" && type != "field_declaration" && type != "formal_parameter" &&
        type != "catch_formal_parameter" && type != "enhanced_for_statement") {
      return;
    }
    const std::string typeName = javaTypeName(field(n, "type"), src_);
    if (typeName.empty() || types_.empty()) return;
    if (type == "formal_parameter" || type == "catch_formal_parameter" || type == "enhanced_for_statement") {
      types_.back()[std::string(nodeText(field(n, "name"), src_))] = typeName;
      return;
    }
    for (uint32_t i = 0; i < namedCount(n); ++i) {
      const TSNode d = ts_node_named_child(n, i);
      if (nodeType(d) == "variable_declarator") types_.back()[std::string(nodeText(field(d, "name"), src_))] = typeName;
    }
  }

  std::string typeOf(const std::string& variable) const {
    for (auto it = types_.rbegin(); it != types_.rend(); ++it) {
      if (auto found = it->find(variable); found != it->end()) return found->second;
    }
    return {};
  }

  void declaration(TSNode n, int parent) {
    const std::string_view type = nodeType(n);
    std::string kind;
    if (type == "class_declaration" || type == "record_declaration") kind = "class";
    if (type == "interface_declaration" || type == "annotation_type_declaration") kind = "interface";
    if (type == "enum_declaration") kind = "enum";
    if (kind.empty()) return;
    const TSNode body = field(n, "body");
    const std::string_view name = nodeText(field(n, "name"), src_);
    const int index = addSymbol(out_, parent, kind, name, n, headerOf(n, body, src_), commentsAbove(n, src_),
                                isPublic(n, src_) ? Exported::Named : Exported::No,
                                parent == namespace_ ? std::string(name) : std::string());
    heritage(n, index);
    types_.emplace_back();  // the fields of this class
    for (uint32_t i = 0; i < namedCount(body); ++i) declare(ts_node_named_child(body, i));
    members(body, index);
    types_.pop_back();
  }

  void heritage(TSNode n, int index) {
    for (uint32_t i = 0; i < namedCount(n); ++i) {
      const TSNode child = ts_node_named_child(n, i);
      const std::string_view type = nodeType(child);
      const char* kind = type == "superclass"                                         ? "extends"
                         : type == "super_interfaces"                                 ? "implements"
                         : type == "extends_interfaces"                               ? "extends"
                                                                                      : nullptr;
      if (!kind) continue;
      std::vector<TSNode> types;
      for (uint32_t j = 0; j < namedCount(child); ++j) {
        const TSNode t = ts_node_named_child(child, j);
        if (nodeType(t) == "type_list") {
          for (uint32_t k = 0; k < namedCount(t); ++k) types.push_back(ts_node_named_child(t, k));
        } else {
          types.push_back(t);
        }
      }
      for (const TSNode t : types) {
        const std::string name = javaTypeName(t, src_);
        if (!name.empty()) out_.refs.push_back({index, kind, name, "", startLine(t)});
      }
    }
  }

  void members(TSNode body, int classIndex) {
    for (uint32_t i = 0; i < namedCount(body); ++i) {
      const TSNode n = ts_node_named_child(body, i);
      const std::string_view type = nodeType(n);
      if (type == "method_declaration" || type == "constructor_declaration" ||
          type == "compact_constructor_declaration") {
        const TSNode methodBody = field(n, "body");
        const int index = addSymbol(out_, classIndex, "method", nodeText(field(n, "name"), src_), n,
                                    headerOf(n, methodBody, src_), commentsAbove(n, src_), Exported::No);
        types_.emplace_back();
        const TSNode params = field(n, "parameters");
        for (uint32_t j = 0; j < namedCount(params); ++j) declare(ts_node_named_child(params, j));
        walkBody(methodBody, index);
        types_.pop_back();
      } else if (type == "enum_body_declarations") {
        members(n, classIndex);
      } else if (type == "field_declaration" || type == "static_initializer" || type == "enum_constant") {
        walkBody(n, classIndex);  // initialisers: attributed to the class
      } else {
        declaration(n, classIndex);  // nested types
      }
    }
  }

  void import(TSNode n) {
    const std::string text = collapseWhitespace(nodeText(n, src_));
    const bool isStatic = startsWith(text, "import static");
    bool wildcard = false;
    std::string path;
    for (uint32_t i = 0; i < namedCount(n); ++i) {
      const TSNode child = ts_node_named_child(n, i);
      if (nodeType(child) == "asterisk") wildcard = true;
      if (nodeType(child) == "scoped_identifier" || nodeType(child) == "identifier") path = std::string(nodeText(child, src_));
    }
    if (path.empty()) return;
    const int line = startLine(n);
    if (isStatic) {  // import static a.b.C.m: depends on the type a.b.C
      const auto dot = path.rfind('.');
      if (!wildcard && dot != std::string::npos) path = path.substr(0, dot);
      out_.imports.push_back({path, line});
      return;
    }
    out_.imports.push_back({path, line});
    if (wildcard) {
      out_.bindings.push_back({"*", "*", path, false, line});
      return;
    }
    const auto dot = path.rfind('.');
    if (dot == std::string::npos) return;
    const std::string name = path.substr(dot + 1);
    out_.bindings.push_back({name, name, path.substr(0, dot), false, line});
  }

  void walkBody(TSNode body, int source) {
    if (ts_node_is_null(body)) return;
    std::vector<TSNode> stack{body};
    while (!stack.empty()) {
      const TSNode n = stack.back();
      stack.pop_back();
      const std::string_view type = nodeType(n);
      declare(n);  // locals: visible to the rest of the method (shadowing is rare enough)
      if (type == "method_invocation") call(n, source);
      if (type == "object_creation_expression") {
        const std::string name = javaTypeName(field(n, "type"), src_);
        if (!name.empty()) out_.refs.push_back({source, "new", name, "", startLine(n)});
      }
      if (type == "line_comment" || type == "block_comment") continue;
      for (uint32_t i = namedCount(n); i-- > 0;) stack.push_back(ts_node_named_child(n, i));
    }
  }

  void call(TSNode n, int source) {
    Reference r{source, "call", std::string(nodeText(field(n, "name"), src_)), "this", startLine(n)};
    const TSNode object = field(n, "object");
    if (!ts_node_is_null(object)) {
      const std::string_view type = nodeType(object);
      r.objectName = type == "this" ? "this" : type == "identifier" ? std::string(nodeText(object, src_)) : "?";
      if (type == "identifier") {
        if (const std::string declared = typeOf(r.objectName); !declared.empty()) r.objectName = declared;
      } else if (type == "field_access" && nodeType(field(object, "object")) == "this") {  // this.repo.save()
        const std::string declared = typeOf(std::string(nodeText(field(object, "field"), src_)));
        if (!declared.empty()) r.objectName = declared;
      }
    }
    out_.refs.push_back(std::move(r));
  }
};

}  // namespace

void extractJava(TSNode root, std::string_view source, FileExtract& out) { JavaWalker(source, out).run(root); }

}  // namespace skelton::detail
