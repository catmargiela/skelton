// Kotlin: the package (a "namespace" symbol), classes, interfaces, enums, objects, companion
// objects (their functions belong to the class), functions, properties, imports, calls.
// Conventions shared with Java:
// - everything is exported unless private, internal or protected;
// - a call to a Capitalized name is an instantiation (Kotlin has no `new`);
// - `x.run()` where x is a property, parameter or local of declared type T (or `val x = T()`) is
//   recorded as `T.run()`; a call without an object may be a method of the enclosing class;
// - in a supertype list, `Base()` (a constructor call) is the class extended, the others are
//   interfaces.
#include "extractor_languages.h"

#include <unordered_map>
#include <vector>

#include "text_utils.h"

namespace skelton::detail {

namespace {

TSNode firstChild(TSNode n, std::string_view type) {
  for (uint32_t i = 0; i < namedCount(n); ++i) {
    const TSNode child = ts_node_named_child(n, i);
    if (nodeType(child) == type) return child;
  }
  return TSNode{};
}

// Type name of a user_type ("a.b.C<T>" -> "C").
std::string ktTypeName(TSNode type, std::string_view source) {
  const std::string_view kind = nodeType(type);
  if (kind == "nullable_type") return ktTypeName(ts_node_named_child(type, 0), source);
  if (kind != "user_type") return {};
  for (uint32_t i = namedCount(type); i-- > 0;) {
    const TSNode child = ts_node_named_child(type, i);
    if (nodeType(child) == "type_identifier") return std::string(nodeText(child, source));
  }
  return {};
}

bool hasKeyword(TSNode n, std::string_view keyword) {
  for (uint32_t i = 0; i < ts_node_child_count(n); ++i) {
    if (nodeType(ts_node_child(n, i)) == keyword) return true;
  }
  return false;
}

class KotlinWalker {
 public:
  KotlinWalker(std::string_view source, FileExtract& out) : src_(source), out_(out) {}

  void run(TSNode root) {
    for (uint32_t i = 0; i < namedCount(root); ++i) {
      const TSNode n = ts_node_named_child(root, i);
      const std::string_view type = nodeType(n);
      if (type == "package_header") {
        const TSNode name = firstChild(n, "identifier");
        namespace_ = addSymbol(out_, 0, "namespace", nodeText(name, src_), n,
                               collapseWhitespace(nodeText(n, src_)), "", Exported::Named);
        out_.symbols.back().endLine = out_.symbols[0].endLine;
      } else if (type == "import_list") {
        for (uint32_t j = 0; j < namedCount(n); ++j) import(ts_node_named_child(n, j));
      } else if (type == "import_header") {
        import(n);
      } else {
        types_.emplace_back();
        declaration(n, namespace_ < 0 ? 0 : namespace_);
        types_.pop_back();
      }
    }
  }

 private:
  std::string_view src_;
  FileExtract& out_;
  int namespace_ = -1;
  std::vector<std::unordered_map<std::string, std::string>> types_;

  Exported visibility(TSNode n) const {
    const TSNode modifiers = firstChild(n, "modifiers");
    const std::string_view text = nodeText(modifiers, src_);
    for (std::string_view hidden : {"private", "internal", "protected"}) {
      if (text.find(hidden) != std::string_view::npos) return Exported::No;
    }
    return Exported::Named;
  }

  int add(int parent, std::string kind, std::string_view name, TSNode n, TSNode body) {
    const bool top = parent == namespace_ || parent == 0;
    return addSymbol(out_, parent, std::move(kind), name, n, headerOf(n, body, src_), commentsAbove(n, src_),
                     visibility(n), top ? std::string(name) : std::string());
  }

  void declaration(TSNode n, int parent) {
    const std::string_view type = nodeType(n);
    if (type == "class_declaration" || type == "object_declaration") {
      std::string kind = hasKeyword(n, "interface") ? "interface" : "class";
      if (nodeText(firstChild(n, "modifiers"), src_).find("enum") != std::string_view::npos) kind = "enum";
      TSNode body = firstChild(n, "class_body");
      if (ts_node_is_null(body)) body = firstChild(n, "enum_class_body");
      const int index = add(parent, kind, nodeText(firstChild(n, "type_identifier"), src_), n, body);
      supertypes(n, index);
      types_.emplace_back();
      if (const TSNode ctor = firstChild(n, "primary_constructor"); !ts_node_is_null(ctor)) {
        for (uint32_t i = 0; i < namedCount(ctor); ++i) declare(ts_node_named_child(ctor, i));
      }
      for (uint32_t i = 0; i < namedCount(body); ++i) declare(ts_node_named_child(body, i));
      members(body, index);
      types_.pop_back();
    } else if (type == "function_declaration") {
      function(n, parent, parent == namespace_ || parent == 0 ? "function" : "method");
    } else if (type == "property_declaration") {
      declare(n);
      if (parent == namespace_ || parent == 0) {
        const TSNode variable = firstChild(n, "variable_declaration");
        const int index = add(parent, "variable", nodeText(firstChild(variable, "simple_identifier"), src_), n, TSNode{});
        walk(n, index);
      } else {
        walk(n, parent);
      }
    }
  }

  void function(TSNode n, int parent, const char* kind) {
    const TSNode body = firstChild(n, "function_body");
    const int index = add(parent, kind, nodeText(firstChild(n, "simple_identifier"), src_), n, body);
    types_.emplace_back();
    const TSNode params = firstChild(n, "function_value_parameters");
    for (uint32_t i = 0; i < namedCount(params); ++i) declare(ts_node_named_child(params, i));
    walk(body, index);
    types_.pop_back();
  }

  void members(TSNode body, int classIndex) {
    for (uint32_t i = 0; i < namedCount(body); ++i) {
      const TSNode n = ts_node_named_child(body, i);
      const std::string_view type = nodeType(n);
      if (type == "function_declaration") {
        function(n, classIndex, "method");
      } else if (type == "companion_object") {
        members(firstChild(n, "class_body"), classIndex);  // Store.make() is called on the class
      } else if (type == "anonymous_initializer" || type == "secondary_constructor" || type == "enum_entry") {
        walk(n, classIndex);
      } else {
        declaration(n, classIndex);
      }
    }
  }

  void supertypes(TSNode n, int index) {
    for (uint32_t i = 0; i < namedCount(n); ++i) {
      const TSNode spec = ts_node_named_child(n, i);
      if (nodeType(spec) != "delegation_specifier") continue;
      const TSNode call = firstChild(spec, "constructor_invocation");
      const TSNode type = ts_node_is_null(call) ? firstChild(spec, "user_type") : firstChild(call, "user_type");
      const std::string name = ktTypeName(type, src_);
      if (!name.empty()) out_.refs.push_back({index, ts_node_is_null(call) ? "implements" : "extends", name, "", startLine(spec)});
    }
  }

  void import(TSNode n) {
    if (nodeType(n) != "import_header") return;
    const std::string path(nodeText(firstChild(n, "identifier"), src_));
    if (path.empty()) return;
    const int line = startLine(n);
    out_.imports.push_back({path, line});
    if (!ts_node_is_null(firstChild(n, "wildcard_import"))) {
      out_.bindings.push_back({"*", "*", path, false, line});
      return;
    }
    const auto dot = path.rfind('.');
    if (dot == std::string::npos) return;
    const std::string name = path.substr(dot + 1);
    const TSNode alias = firstChild(n, "import_alias");
    const std::string local = ts_node_is_null(alias) ? name : std::string(nodeText(ts_node_named_child(alias, 0), src_));
    out_.bindings.push_back({local, name, path.substr(0, dot), false, line});
  }

  // `x: T` (parameter, property) or `val x = T(…)`.
  void declare(TSNode n) {
    if (types_.empty()) return;
    const std::string_view type = nodeType(n);
    TSNode nameNode{}, typeNode{}, value{};  // zero = null node
    if (type == "parameter" || type == "class_parameter") {
      nameNode = firstChild(n, "simple_identifier");
      typeNode = firstChild(n, "user_type");
      if (ts_node_is_null(typeNode)) typeNode = firstChild(n, "nullable_type");
    } else if (type == "property_declaration") {
      const TSNode variable = firstChild(n, "variable_declaration");
      nameNode = firstChild(variable, "simple_identifier");
      typeNode = firstChild(variable, "user_type");
      if (ts_node_is_null(typeNode)) typeNode = firstChild(variable, "nullable_type");
      value = firstChild(n, "call_expression");
    } else {
      return;
    }
    std::string t = ktTypeName(typeNode, src_);
    if (t.empty() && !ts_node_is_null(value)) {
      const TSNode callee = ts_node_named_child(value, 0);
      if (nodeType(callee) == "simple_identifier" && startsUppercase(nodeText(callee, src_))) {
        t = std::string(nodeText(callee, src_));
      }
    }
    if (!t.empty() && !ts_node_is_null(nameNode)) types_.back()[std::string(nodeText(nameNode, src_))] = t;
  }

  std::string typeOf(const std::string& variable) const {
    for (auto it = types_.rbegin(); it != types_.rend(); ++it) {
      if (auto found = it->find(variable); found != it->end()) return found->second;
    }
    return {};
  }

  void walk(TSNode body, int source) {
    std::vector<TSNode> stack{body};
    while (!stack.empty()) {
      const TSNode n = stack.back();
      stack.pop_back();
      const std::string_view type = nodeType(n);
      if (type == "property_declaration") declare(n);
      if (type == "call_expression") call(n, source);
      if (type == "line_comment" || type == "multiline_comment" || type == "function_declaration" ||
          type == "class_declaration" || type == "object_declaration") {
        continue;
      }
      for (uint32_t i = namedCount(n); i-- > 0;) stack.push_back(ts_node_named_child(n, i));
    }
  }

  std::string receiver(TSNode object) const {
    const std::string_view type = nodeType(object);
    if (type == "this_expression") return "this";
    if (type == "simple_identifier") {
      const std::string name(nodeText(object, src_));
      const std::string declared = typeOf(name);
      return declared.empty() ? name : declared;
    }
    if (type == "navigation_expression" && nodeType(ts_node_named_child(object, 0)) == "this_expression") {
      const TSNode suffix = firstChild(object, "navigation_suffix");
      const std::string declared = typeOf(std::string(nodeText(firstChild(suffix, "simple_identifier"), src_)));
      return declared.empty() ? "?" : declared;
    }
    return "?";
  }

  void call(TSNode n, int source) {
    const TSNode callee = ts_node_named_child(n, 0);
    const std::string_view type = nodeType(callee);
    Reference r{source, "call", "", "", startLine(n)};
    if (type == "simple_identifier") {
      r.name = std::string(nodeText(callee, src_));
      if (startsUppercase(r.name)) r.kind = "new";
    } else if (type == "navigation_expression") {
      const TSNode suffix = firstChild(callee, "navigation_suffix");
      r.name = std::string(nodeText(firstChild(suffix, "simple_identifier"), src_));
      r.objectName = receiver(ts_node_named_child(callee, 0));
    }
    if (!r.name.empty()) out_.refs.push_back(std::move(r));
  }
};

}  // namespace

void extractKotlin(TSNode root, std::string_view source, FileExtract& out) { KotlinWalker(source, out).run(root); }

}  // namespace skelton::detail
