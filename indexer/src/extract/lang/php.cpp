// PHP: namespaces, classes, interfaces, traits, enums, functions, methods, `use` imports, calls
// and `new`, on the namespace model of Java (App\Store becomes "App.Store"). Conventions:
// - classes and functions are exported, methods are not (as in the other languages);
// - `$this->f()`, `self::f()`, `static::f()` are calls on "this"; `Helper::make()` is a call on
//   Helper; `$x->f()` where $x has a declared type (parameter, property, `$x = new T()`) is
//   recorded as `T.f()`; `use SomeTrait;` inside a class is recorded as "implements".
#include "extract/languages.h"

#include <unordered_map>
#include <vector>

#include "util/text_utils.h"

namespace skelton::detail {

namespace {

std::string dotted(std::string_view name) {
  std::string out(name);
  while (!out.empty() && out.front() == '\\') out.erase(out.begin());
  for (char& c : out) {
    if (c == '\\') c = '.';
  }
  return out;
}

// Last part of Foo, \App\Foo, App\Foo.
std::string phpName(TSNode n, std::string_view source) {
  const std::string_view type = nodeType(n);
  if (type == "name") return std::string(nodeText(n, source));
  if (type == "qualified_name" || type == "named_type") {
    for (uint32_t i = namedCount(n); i-- > 0;) {
      const TSNode child = namedChild(n, i);
      if (nodeType(child) == "name" || nodeType(child) == "qualified_name") return phpName(child, source);
    }
  }
  if (type == "optional_type") return phpName(namedChild(n, 0), source);
  return {};
}

// "$order" -> "order"
std::string variable(TSNode n, std::string_view source) {
  if (nodeType(n) != "variable_name") return {};
  return std::string(nodeText(namedChild(n, 0), source));
}

class PhpWalker {
 public:
  PhpWalker(std::string_view source, FileExtract& out) : src_(source), out_(out) {}

  void run(TSNode root) { container(root, 0); }

 private:
  std::string_view src_;
  FileExtract& out_;
  int namespace_ = 0;  // the namespace following `namespace X;` statements belong to
  std::vector<std::unordered_map<std::string, std::string>> types_;

  void container(TSNode n, int parent) {
    for (uint32_t i = 0; i < namedCount(n); ++i) {
      const TSNode child = namedChild(n, i);
      const std::string_view type = nodeType(child);
      if (type == "namespace_definition") {
        const std::string name = dotted(nodeText(field(child, "name"), src_));
        const int index = addSymbol(out_, 0, "namespace", name, child, "namespace " + name, "", Exported::Named);
        const TSNode body = field(child, "body");
        if (ts_node_is_null(body)) {
          out_.symbols.back().endLine = out_.symbols[0].endLine;
          namespace_ = index;
        } else {
          container(body, index);
        }
      } else if (type == "namespace_use_declaration") {
        use(child);
      } else if (type == "compound_statement") {
        container(child, parent);
      } else {
        declaration(child, parent == 0 ? namespace_ : parent);
      }
    }
  }

  void declaration(TSNode n, int parent) {
    const std::string_view type = nodeType(n);
    const std::string_view name = nodeText(field(n, "name"), src_);
    if (type == "function_definition") {
      const TSNode body = field(n, "body");
      const int index = addSymbol(out_, parent, "function", name, n, headerOf(n, body, src_), commentsAbove(n, src_),
                                  Exported::Named, std::string(name));
      types_.emplace_back();
      parameters(field(n, "parameters"));
      walk(body, index);
      types_.pop_back();
      return;
    }
    std::string kind;
    if (type == "class_declaration" || type == "trait_declaration") kind = "class";
    if (type == "interface_declaration") kind = "interface";
    if (type == "enum_declaration") kind = "enum";
    if (kind.empty()) return;
    const TSNode body = field(n, "body");
    const int index = addSymbol(out_, parent, kind, name, n, headerOf(n, body, src_), commentsAbove(n, src_),
                                Exported::Named, std::string(name));
    for (uint32_t i = 0; i < namedCount(n); ++i) {
      const TSNode child = namedChild(n, i);
      const std::string_view childType = nodeType(child);
      if (childType == "base_clause") heritage(child, index, "extends");
      if (childType == "class_interface_clause") heritage(child, index, "implements");
    }
    types_.emplace_back();
    for (uint32_t i = 0; i < namedCount(body); ++i) declare(namedChild(body, i));
    members(body, index);
    types_.pop_back();
  }

  void heritage(TSNode clause, int index, const char* kind) {
    for (uint32_t i = 0; i < namedCount(clause); ++i) {
      const std::string name = phpName(namedChild(clause, i), src_);
      if (!name.empty()) out_.refs.push_back({index, kind, name, "", startLine(clause)});
    }
  }

  void members(TSNode body, int classIndex) {
    for (uint32_t i = 0; i < namedCount(body); ++i) {
      const TSNode n = namedChild(body, i);
      const std::string_view type = nodeType(n);
      if (type == "method_declaration") {
        const TSNode methodBody = field(n, "body");
        const int index = addSymbol(out_, classIndex, "method", nodeText(field(n, "name"), src_), n,
                                    headerOf(n, methodBody, src_), commentsAbove(n, src_), Exported::No);
        types_.emplace_back();
        parameters(field(n, "parameters"));
        walk(methodBody, index);
        types_.pop_back();
      } else if (type == "use_declaration") {  // traits
        heritage(n, classIndex, "implements");
      } else {
        walk(n, classIndex);
      }
    }
  }

  void use(TSNode n) {
    const int line = startLine(n);
    std::string prefix;
    for (uint32_t i = 0; i < namedCount(n); ++i) {
      const TSNode child = namedChild(n, i);
      const std::string_view type = nodeType(child);
      if (type == "namespace_name") prefix = dotted(nodeText(child, src_));
      if (type == "namespace_use_clause") clause(child, "", line);
      if (type == "namespace_use_group") {
        for (uint32_t j = 0; j < namedCount(child); ++j) clause(namedChild(child, j), prefix, line);
      }
    }
  }

  // App\Util\Helper [as H] -> binds H (or Helper) to Helper of namespace App.Util.
  void clause(TSNode n, const std::string& prefix, int line) {
    if (nodeType(n) != "namespace_use_clause") return;
    const TSNode alias = field(n, "alias");
    std::string full;
    for (uint32_t i = 0; i < namedCount(n); ++i) {
      const TSNode child = namedChild(n, i);
      if (ts_node_eq(child, alias)) continue;
      if (nodeType(child) == "qualified_name" || nodeType(child) == "name") full = dotted(nodeText(child, src_));
    }
    if (full.empty()) return;
    if (!prefix.empty()) full = prefix + "." + full;
    const auto dot = full.rfind('.');
    if (dot == std::string::npos) return;
    const std::string name = full.substr(dot + 1);
    out_.imports.push_back({full, line});
    out_.bindings.push_back({ts_node_is_null(alias) ? name : std::string(nodeText(alias, src_)), name,
                             full.substr(0, dot), false, line});
  }

  void parameters(TSNode list) {
    for (uint32_t i = 0; i < namedCount(list); ++i) {
      const TSNode p = namedChild(list, i);
      const std::string type = phpName(field(p, "type"), src_);
      const std::string name = variable(field(p, "name"), src_);
      if (!type.empty() && !name.empty() && !types_.empty()) types_.back()[name] = type;
    }
  }

  void declare(TSNode n) {
    if (types_.empty()) return;
    const std::string_view type = nodeType(n);
    if (type == "property_declaration") {
      const std::string declared = phpName(field(n, "type"), src_);
      for (uint32_t i = 0; i < namedCount(n); ++i) {
        const TSNode element = namedChild(n, i);
        if (nodeType(element) == "property_element" && !declared.empty()) {
          types_.back()[variable(field(element, "name"), src_)] = declared;
        }
      }
    } else if (type == "method_declaration" && nodeText(field(n, "name"), src_) == "__construct") {
      parameters(field(n, "parameters"));  // promoted properties: public function __construct(private Repo $repo)
    } else if (type == "assignment_expression" && nodeType(field(n, "right")) == "object_creation_expression") {
      const std::string name = variable(field(n, "left"), src_);
      const std::string created = phpName(namedChild(field(n, "right"), 0), src_);
      if (!name.empty() && !created.empty()) types_.back()[name] = created;
    }
  }

  std::string typeOf(const std::string& name) const {
    for (auto it = types_.rbegin(); it != types_.rend(); ++it) {
      if (auto found = it->find(name); found != it->end()) return found->second;
    }
    return {};
  }

  std::string receiver(TSNode object) const {
    const std::string_view type = nodeType(object);
    if (type == "variable_name") {
      const std::string name = variable(object, src_);
      if (name == "this") return "this";
      const std::string declared = typeOf(name);
      return declared.empty() ? "?" : declared;
    }
    if (type == "member_access_expression" && variable(field(object, "object"), src_) == "this") {
      const std::string declared = typeOf(std::string(nodeText(field(object, "name"), src_)));
      return declared.empty() ? "?" : declared;
    }
    return "?";
  }

  void walk(TSNode body, int source) {
    if (ts_node_is_null(body)) return;
    std::vector<TSNode> stack{body};
    while (!stack.empty()) {
      const TSNode n = stack.back();
      stack.pop_back();
      const std::string_view type = nodeType(n);
      declare(n);
      const int line = startLine(n);
      if (type == "function_call_expression") {
        const std::string name = phpName(field(n, "function"), src_);
        if (!name.empty()) out_.refs.push_back({source, "call", name, "", line});
      } else if (type == "member_call_expression" || type == "nullsafe_member_call_expression") {
        out_.refs.push_back({source, "call", std::string(nodeText(field(n, "name"), src_)),
                             receiver(field(n, "object")), line});
      } else if (type == "scoped_call_expression") {
        const TSNode scope = field(n, "scope");
        const std::string_view scopeText = nodeText(scope, src_);
        const std::string object = scopeText == "self" || scopeText == "static" ? "this"
                                   : scopeText == "parent"                       ? "?"
                                                                                 : phpName(scope, src_);
        out_.refs.push_back({source, "call", std::string(nodeText(field(n, "name"), src_)), object.empty() ? "?" : object, line});
      } else if (type == "object_creation_expression") {
        const std::string name = phpName(namedChild(n, 0), src_);
        if (!name.empty()) out_.refs.push_back({source, "new", name, "", line});
      }
      if (type == "comment" || type == "function_definition" || type == "class_declaration") continue;
      for (uint32_t i = namedCount(n); i-- > 0;) stack.push_back(namedChild(n, i));
    }
  }
};

}  // namespace

void extractPhp(TSNode root, std::string_view source, FileExtract& out) { PhpWalker(source, out).run(root); }

}  // namespace skelton::detail
