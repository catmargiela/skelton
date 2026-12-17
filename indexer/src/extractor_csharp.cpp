// C#: namespaces (block and file-scoped), classes, structs, records, interfaces, enums, methods,
// constructors, `using` directives, calls and `new`. Conventions shared with Java:
// - `public` is exported; qualified names leave the namespace out;
// - a call without an object is a call on "this";
// - `x.Run()` where x is a field, property, parameter or local of declared type T (or
//   `var x = new T()`) is recorded as `T.Run()`;
// - `using A.B;` brings every type of namespace A.B; `using X = A.B.C;` binds X to C.
// In a base list, a name like IFoo (I + capital) is an interface, anything else the base class.
#include "extractor_languages.h"

#include <unordered_map>
#include <vector>

#include "text_utils.h"

namespace skelton::detail {

namespace {

std::string csTypeName(TSNode type, std::string_view source) {
  const std::string_view kind = nodeType(type);
  if (kind == "identifier") return std::string(nodeText(type, source));
  if (kind == "generic_name") return csTypeName(ts_node_named_child(type, 0), source);
  if (kind == "qualified_name") return csTypeName(field(type, "name"), source);
  if (kind == "nullable_type" || kind == "array_type") return csTypeName(ts_node_named_child(type, 0), source);
  return {};
}

bool looksLikeInterface(std::string_view name) {
  return name.size() > 1 && name[0] == 'I' && name[1] >= 'A' && name[1] <= 'Z';
}

class CSharpWalker {
 public:
  CSharpWalker(std::string_view source, FileExtract& out) : src_(source), out_(out) {}

  void run(TSNode root) { container(root, 0, true); }

 private:
  std::string_view src_;
  FileExtract& out_;
  std::vector<std::unordered_map<std::string, std::string>> types_;

  bool isPublic(TSNode n) const {
    for (uint32_t i = 0; i < namedCount(n); ++i) {
      const TSNode child = ts_node_named_child(n, i);
      if (nodeType(child) == "modifier" && nodeText(child, src_) == "public") return true;
    }
    return false;
  }

  // Namespaces and type declarations of a compilation unit or a namespace body.
  void container(TSNode n, int parent, bool inNamespace) {
    for (uint32_t i = 0; i < namedCount(n); ++i) {
      const TSNode child = ts_node_named_child(n, i);
      const std::string_view type = nodeType(child);
      if (type == "using_directive") {
        using_(child);
      } else if (type == "namespace_declaration" || type == "file_scoped_namespace_declaration") {
        const int index = addSymbol(out_, parent, "namespace", nodeText(field(child, "name"), src_), child,
                                    "namespace " + std::string(nodeText(field(child, "name"), src_)), "",
                                    Exported::Named);
        if (type == "file_scoped_namespace_declaration") out_.symbols.back().endLine = out_.symbols[0].endLine;
        const TSNode body = field(child, "body");
        container(ts_node_is_null(body) ? child : body, index, true);
      } else {
        declaration(child, parent, inNamespace && (parent == 0 || out_.symbols[static_cast<std::size_t>(parent)].kind == "namespace"));
      }
    }
  }

  void declaration(TSNode n, int parent, bool topOfNamespace) {
    const std::string_view type = nodeType(n);
    std::string kind;
    if (type == "class_declaration" || type == "struct_declaration" || type == "record_declaration") kind = "class";
    if (type == "interface_declaration") kind = "interface";
    if (type == "enum_declaration") kind = "enum";
    if (kind.empty()) return;
    const std::string_view name = nodeText(field(n, "name"), src_);
    const TSNode body = field(n, "body");
    const int index = addSymbol(out_, parent, kind, name, n, headerOf(n, body, src_), commentsAbove(n, src_),
                                isPublic(n) ? Exported::Named : Exported::No,
                                topOfNamespace ? std::string(name) : std::string());
    for (uint32_t i = 0; i < namedCount(n); ++i) {
      if (nodeType(ts_node_named_child(n, i)) == "base_list") bases(ts_node_named_child(n, i), index);
    }
    if (kind == "enum") return;
    types_.emplace_back();
    for (uint32_t i = 0; i < namedCount(body); ++i) declare(ts_node_named_child(body, i));
    members(body, index);
    types_.pop_back();
  }

  void bases(TSNode list, int index) {
    bool first = true;
    for (uint32_t i = 0; i < namedCount(list); ++i) {
      TSNode t = ts_node_named_child(list, i);
      if (nodeType(t) == "primary_constructor_base_type") t = ts_node_named_child(t, 0);
      const std::string name = csTypeName(t, src_);
      if (name.empty()) continue;
      const bool isInterface = looksLikeInterface(name) || !first;
      out_.refs.push_back({index, isInterface ? "implements" : "extends", name, "", startLine(t)});
      first = false;
    }
  }

  void members(TSNode body, int classIndex) {
    for (uint32_t i = 0; i < namedCount(body); ++i) {
      const TSNode n = ts_node_named_child(body, i);
      const std::string_view type = nodeType(n);
      if (type == "method_declaration" || type == "constructor_declaration" || type == "destructor_declaration") {
        const TSNode methodBody = field(n, "body");
        const int index = addSymbol(out_, classIndex, "method", nodeText(field(n, "name"), src_), n,
                                    headerOf(n, methodBody, src_), commentsAbove(n, src_), Exported::No);
        types_.emplace_back();
        const TSNode params = field(n, "parameters");
        for (uint32_t j = 0; j < namedCount(params); ++j) declare(ts_node_named_child(params, j));
        walkBody(n, index);  // body, and `: base(…)` / `this(…)` initialisers
        types_.pop_back();
      } else if (type == "field_declaration" || type == "property_declaration" || type == "event_field_declaration") {
        walkBody(n, classIndex);
      } else {
        declaration(n, classIndex, false);  // nested types
      }
    }
  }

  void using_(TSNode n) {
    const TSNode alias = field(n, "name");
    std::string path;
    for (uint32_t i = 0; i < namedCount(n); ++i) {
      const TSNode child = ts_node_named_child(n, i);
      if (ts_node_eq(child, alias)) continue;
      const std::string_view type = nodeType(child);
      if (type == "qualified_name" || type == "identifier" || type == "generic_name") path = std::string(nodeText(child, src_));
    }
    if (path.empty()) return;
    const int line = startLine(n);
    const bool isStatic = collapseWhitespace(nodeText(n, src_)).find("using static") != std::string::npos;
    const auto dot = path.rfind('.');
    if (!ts_node_is_null(alias) && dot != std::string::npos) {  // using X = A.B.C;
      out_.imports.push_back({path, line});
      out_.bindings.push_back({std::string(nodeText(alias, src_)), path.substr(dot + 1), path.substr(0, dot), false, line});
    } else if (isStatic) {
      out_.imports.push_back({path, line});
    } else {
      out_.bindings.push_back({"*", "*", path, false, line});  // a namespace: no file to link to
    }
  }

  void declare(TSNode n) {
    const std::string_view type = nodeType(n);
    if (type == "parameter") {
      const std::string t = csTypeName(field(n, "type"), src_);
      if (!t.empty() && !types_.empty()) types_.back()[std::string(nodeText(field(n, "name"), src_))] = t;
      return;
    }
    if (type == "property_declaration") {
      const std::string t = csTypeName(field(n, "type"), src_);
      if (!t.empty() && !types_.empty()) types_.back()[std::string(nodeText(field(n, "name"), src_))] = t;
      return;
    }
    if (type == "field_declaration" || type == "local_declaration_statement") {
      for (uint32_t i = 0; i < namedCount(n); ++i) {
        const TSNode child = ts_node_named_child(n, i);
        if (nodeType(child) == "variable_declaration") declare(child);
      }
      return;
    }
    if (type != "variable_declaration" || types_.empty()) return;
    const TSNode typeNode = field(n, "type");
    const bool implicit = nodeText(typeNode, src_) == "var";
    const std::string declared = csTypeName(typeNode, src_);
    for (uint32_t i = 0; i < namedCount(n); ++i) {
      const TSNode d = ts_node_named_child(n, i);
      if (nodeType(d) != "variable_declarator") continue;
      std::string t = implicit ? "" : declared;
      if (implicit) {  // var x = new T(…)
        for (uint32_t j = 0; j < namedCount(d); ++j) {
          const TSNode value = ts_node_named_child(d, j);
          if (nodeType(value) == "object_creation_expression") t = csTypeName(field(value, "type"), src_);
        }
      }
      if (!t.empty()) types_.back()[std::string(nodeText(field(d, "name"), src_))] = t;
    }
  }

  std::string typeOf(const std::string& variable) const {
    for (auto it = types_.rbegin(); it != types_.rend(); ++it) {
      if (auto found = it->find(variable); found != it->end()) return found->second;
    }
    return {};
  }

  void walkBody(TSNode body, int source) {
    std::vector<TSNode> stack{body};
    while (!stack.empty()) {
      const TSNode n = stack.back();
      stack.pop_back();
      const std::string_view type = nodeType(n);
      if (type == "local_declaration_statement") declare(n);
      if (type == "invocation_expression") call(n, source);
      if (type == "object_creation_expression") {
        const std::string name = csTypeName(field(n, "type"), src_);
        if (!name.empty()) out_.refs.push_back({source, "new", name, "", startLine(n)});
      }
      if (type == "comment") continue;
      for (uint32_t i = namedCount(n); i-- > 0;) stack.push_back(ts_node_named_child(n, i));
    }
  }

  void call(TSNode n, int source) {
    const TSNode fn = field(n, "function");
    const std::string_view type = nodeType(fn);
    Reference r{source, "call", "", "this", startLine(n)};
    if (type == "identifier" || type == "generic_name") {
      r.name = csTypeName(fn, src_);
    } else if (type == "member_access_expression") {
      r.name = csTypeName(field(fn, "name"), src_);
      const TSNode object = field(fn, "expression");
      const std::string_view objectType = nodeType(object);
      if (objectType == "this_expression" || objectType == "this") {
        r.objectName = "this";
      } else if (objectType == "identifier") {
        r.objectName = std::string(nodeText(object, src_));
        if (const std::string declared = typeOf(r.objectName); !declared.empty()) r.objectName = declared;
      } else if (objectType == "member_access_expression" &&
                 (nodeType(field(object, "expression")) == "this_expression" ||
                  nodeType(field(object, "expression")) == "this")) {  // this.repo.Save()
        const std::string declared = typeOf(csTypeName(field(object, "name"), src_));
        r.objectName = declared.empty() ? "?" : declared;
      } else {
        r.objectName = "?";
      }
    } else {
      return;
    }
    if (!r.name.empty()) out_.refs.push_back(std::move(r));
  }
};

}  // namespace

void extractCSharp(TSNode root, std::string_view source, FileExtract& out) { CSharpWalker(source, out).run(root); }

}  // namespace skelton::detail
