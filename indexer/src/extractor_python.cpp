// Python: symbols (functions, classes, methods, module variables), imports and references.
// Conventions follow the TypeScript extractor so the resolver can stay the same:
// - a module-level name not starting with "_" is exported;
// - `import a.b as m` binds m to the module ("*"); `from m import x` binds x;
// - `self.f()` / `cls.f()` are recorded with the object "this";
// - a call to a Capitalized name is recorded as "new" (PEP 8: classes are Capitalized).
#include "extractor_languages.h"

#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

#include "text_utils.h"

namespace skelton::detail {

namespace {

constexpr std::size_t kMaxSignatureBytes = 200;
constexpr std::size_t kMaxDocBytes = 300;

std::string unquote(std::string_view text) {
  std::size_t start = 0;
  while (start < text.size() && std::string_view("rRbBuUfF").find(text[start]) != std::string_view::npos) ++start;
  text.remove_prefix(start);
  for (std::string_view q : {"\"\"\"", "'''", "\"", "'"}) {
    if (text.size() >= 2 * q.size() && startsWith(text, q) && endsWith(text, q)) {
      return std::string(text.substr(q.size(), text.size() - 2 * q.size()));
    }
  }
  return std::string(text);
}

// The docstring: a string written as the first statement of a body.
std::string docstring(TSNode body, std::string_view source) {
  if (nodeType(body) != "block" || ts_node_named_child_count(body) == 0) return {};
  const TSNode first = ts_node_named_child(body, 0);
  if (nodeType(first) != "expression_statement" || ts_node_named_child_count(first) != 1) return {};
  const TSNode str = ts_node_named_child(first, 0);
  if (nodeType(str) != "string") return {};
  return truncateUtf8(collapseWhitespace(unquote(nodeText(str, source))), kMaxDocBytes);
}

// "# comment" lines right above a declaration, when it has no docstring.
std::string commentAbove(TSNode decl, std::string_view source) {
  std::vector<std::string> lines;
  int expected = startLine(decl) - 1;
  for (TSNode prev = ts_node_prev_sibling(decl); nodeType(prev) == "comment" && endLine(prev) == expected;
       prev = ts_node_prev_sibling(prev), --expected) {
    std::string_view text = nodeText(prev, source);
    while (!text.empty() && (text.front() == '#' || text.front() == ' ')) text.remove_prefix(1);
    lines.insert(lines.begin(), std::string(text));
  }
  std::string joined;
  for (const auto& l : lines) joined += l + " ";
  return truncateUtf8(collapseWhitespace(joined), kMaxDocBytes);
}

// "def add(a: int, b: int) -> int" / "class Service(Base)": the header without its ':'.
std::string header(TSNode decl, TSNode body, std::string_view source) {
  std::string_view text = nodeText(decl, source);
  if (!ts_node_is_null(body) && ts_node_start_byte(body) > ts_node_start_byte(decl)) {
    text = text.substr(0, ts_node_start_byte(body) - ts_node_start_byte(decl));
  }
  std::string sig = collapseWhitespace(text);
  while (!sig.empty() && (sig.back() == ':' || sig.back() == ' ')) sig.pop_back();
  return truncateUtf8(sig, kMaxSignatureBytes);
}

// "a", "a.b.c" for a chain of plain names; "" for anything else (calls, subscripts…).
std::string dottedName(TSNode n, std::string_view source) {
  const std::string_view type = nodeType(n);
  if (type == "identifier") return std::string(nodeText(n, source));
  if (type != "attribute") return {};
  const std::string object = dottedName(field(n, "object"), source);
  return object.empty() ? std::string() : object + "." + std::string(nodeText(field(n, "attribute"), source));
}

bool isCapitalized(std::string_view name) { return !name.empty() && name.front() >= 'A' && name.front() <= 'Z'; }

struct Frame {
  TSNode node;
  int parent;
  bool inClass;  // directly in a class body: functions are methods
};

class PythonWalker {
 public:
  PythonWalker(std::string_view source, FileExtract& out) : src_(source), out_(out) {}

  void run(TSNode root) {
    std::vector<Frame> stack{{root, 0, false}};
    while (!stack.empty()) {
      const Frame f = stack.back();
      stack.pop_back();
      int childParent = f.parent;
      bool childInClass = false;
      if (!visit(f, childParent, childInClass)) continue;
      for (uint32_t i = ts_node_named_child_count(f.node); i-- > 0;) {
        stack.push_back({ts_node_named_child(f.node, i), childParent, childInClass});
      }
    }
  }

 private:
  std::string_view src_;
  FileExtract& out_;

  int addSymbol(int parent, std::string kind, std::string_view name, TSNode decl, TSNode body, std::string signature,
                bool exported) {
    Symbol s;
    s.parent = parent;
    s.kind = std::move(kind);
    s.name = std::string(name);
    s.qualifiedName = parent > 0 ? out_.symbols[static_cast<std::size_t>(parent)].qualifiedName + "." + s.name : s.name;
    s.signature = std::move(signature);
    s.doc = docstring(body, src_);
    if (s.doc.empty()) {
      const TSNode parentNode = ts_node_parent(decl);
      s.doc = commentAbove(nodeType(parentNode) == "decorated_definition" ? parentNode : decl, src_);
    }
    s.startLine = startLine(decl);
    s.endLine = endLine(decl);
    s.exported = exported ? Exported::Named : Exported::No;
    out_.symbols.push_back(std::move(s));
    return static_cast<int>(out_.symbols.size()) - 1;
  }

  bool visit(const Frame& f, int& childParent, bool& childInClass) {
    const TSNode n = f.node;
    const std::string_view type = nodeType(n);
    if (type == "function_definition") {
      const std::string_view name = nodeText(field(n, "name"), src_);
      const TSNode body = field(n, "body");
      childParent = addSymbol(f.parent, f.inClass ? "method" : "function", name, n, body, header(n, body, src_),
                              f.parent == 0 && !startsWith(name, "_"));
    } else if (type == "class_definition") {
      const std::string_view name = nodeText(field(n, "name"), src_);
      const TSNode body = field(n, "body");
      childParent = addSymbol(f.parent, "class", name, n, body, header(n, body, src_),
                              f.parent == 0 && !startsWith(name, "_"));
      childInClass = true;
      addSuperclasses(field(n, "superclasses"), childParent);
    } else if (type == "decorated_definition") {
      childInClass = f.inClass;  // a decorated method is still a method
    } else if (type == "block") {
      childInClass = f.inClass;
    } else if (type == "expression_statement" && f.parent == 0 && isModuleLevel(n)) {
      visitModuleAssignment(n, childParent);
    } else if (type == "import_statement") {
      handleImport(n);
      return false;
    } else if (type == "import_from_statement") {
      handleFromImport(n);
      return false;
    } else if (type == "call") {
      handleCall(n, f.parent);
    } else if (type == "comment" || type == "string") {
      return false;
    }
    return true;
  }

  static bool isModuleLevel(TSNode statement) { return nodeType(ts_node_parent(statement)) == "module"; }

  // NAME = value  /  NAME: type = value  /  handler = lambda …: module-level symbols.
  void visitModuleAssignment(TSNode statement, int& childParent) {
    if (ts_node_named_child_count(statement) != 1) return;
    const TSNode assign = ts_node_named_child(statement, 0);
    if (nodeType(assign) != "assignment") return;
    const TSNode left = field(assign, "left");
    if (nodeType(left) != "identifier") return;  // tuple unpacking: no single name
    const std::string_view name = nodeText(left, src_);
    const TSNode right = field(assign, "right");
    const bool isLambda = nodeType(right) == "lambda";
    std::string sig = header(assign, right, src_);
    while (!sig.empty() && (sig.back() == '=' || sig.back() == ' ')) sig.pop_back();
    childParent = addSymbol(0, isLambda ? "function" : "variable", name, assign, TSNode{}, sig, !startsWith(name, "_"));
  }

  void addSuperclasses(TSNode args, int classIndex) {
    if (ts_node_is_null(args)) return;  // class A: no parentheses
    for (uint32_t i = 0; i < ts_node_named_child_count(args); ++i) {
      const TSNode arg = ts_node_named_child(args, i);
      const std::string_view type = nodeType(arg);
      Reference r;
      r.source = classIndex;
      r.kind = "extends";
      r.line = startLine(arg);
      if (type == "identifier") {
        r.name = std::string(nodeText(arg, src_));
      } else if (type == "attribute") {  // models.Model
        r.name = std::string(nodeText(field(arg, "attribute"), src_));
        r.objectName = dottedName(field(arg, "object"), src_);
        if (r.objectName.empty()) r.objectName = "?";
      } else {
        continue;  // metaclass=…, Generic[T]…
      }
      if (r.name == "object") continue;
      out_.refs.push_back(std::move(r));
    }
  }

  void handleCall(TSNode call, int source) {
    const TSNode fn = field(call, "function");
    Reference r;
    r.source = source;
    r.line = startLine(call);
    if (nodeType(fn) == "identifier") {
      r.name = std::string(nodeText(fn, src_));
    } else if (nodeType(fn) == "attribute") {
      r.name = std::string(nodeText(field(fn, "attribute"), src_));
      const TSNode object = field(fn, "object");
      r.objectName = dottedName(object, src_);
      if (r.objectName == "self" || r.objectName == "cls") r.objectName = "this";
      if (r.objectName.empty()) r.objectName = "?";
    } else {
      return;
    }
    r.kind = isCapitalized(r.name) ? "new" : "call";
    out_.refs.push_back(std::move(r));
  }

  void bind(std::string local, std::string imported, std::string module, int line) {
    out_.bindings.push_back({std::move(local), std::move(imported), std::move(module), false, line});
  }

  // import a.b.c  /  import a.b as m
  void handleImport(TSNode n) {
    for (uint32_t i = 0; i < ts_node_named_child_count(n); ++i) {
      const TSNode item = ts_node_named_child(n, i);
      const int line = startLine(item);
      if (nodeType(item) == "aliased_import") {
        const std::string module(nodeText(field(item, "name"), src_));
        bind(std::string(nodeText(field(item, "alias"), src_)), "*", module, line);
        out_.imports.push_back({module, line});
      } else if (nodeType(item) == "dotted_name") {
        const std::string module(nodeText(item, src_));
        bind(module, "*", module, line);  // used as a.b.c.f()
        if (const auto dot = module.find('.'); dot != std::string::npos) {
          bind(module.substr(0, dot), "*", module.substr(0, dot), line);  // `import a.b` also binds a
        }
        out_.imports.push_back({module, line});
      }
    }
  }

  // from m import x, y as z  /  from . import mod  /  from m import *
  void handleFromImport(TSNode n) {
    const TSNode moduleNode = field(n, "module_name");
    const std::string module(nodeText(moduleNode, src_));
    const int line = startLine(n);
    out_.imports.push_back({module, line});
    const std::string prefix = endsWith(module, ".") ? module : module + ".";
    for (uint32_t i = 0; i < ts_node_named_child_count(n); ++i) {
      const TSNode item = ts_node_named_child(n, i);
      if (ts_node_eq(item, moduleNode)) continue;
      const std::string_view type = nodeType(item);
      if (type == "wildcard_import") {
        bind("*", "*", module, line);
        continue;
      }
      std::string imported, local;
      if (type == "aliased_import") {
        imported = std::string(nodeText(field(item, "name"), src_));
        local = std::string(nodeText(field(item, "alias"), src_));
      } else if (type == "dotted_name") {
        imported = local = std::string(nodeText(item, src_));
      } else {
        continue;
      }
      bind(local, imported, module, line);
      out_.imports.push_back({prefix + imported, line});  // `from pkg import mod`: maybe a module
    }
  }
};

}  // namespace

// Imports inside functions are common (`from .testing import Client as cls` in two functions);
// bindings are file-wide, so a name bound to two different things is dropped: no link beats a
// wrong one.
void dropAmbiguousBindings(FileExtract& out) {
  std::unordered_map<std::string, std::pair<std::string, std::string>> first;
  std::unordered_set<std::string> ambiguous;
  for (const auto& b : out.bindings) {
    if (b.localName == "*") continue;
    const auto [it, added] = first.try_emplace(b.localName, b.specifier, b.importedName);
    if (!added && it->second != std::pair{b.specifier, b.importedName}) ambiguous.insert(b.localName);
  }
  std::erase_if(out.bindings, [&](const ImportBinding& b) { return ambiguous.count(b.localName) > 0; });
}

void extractPython(TSNode root, std::string_view source, FileExtract& out) {
  PythonWalker(source, out).run(root);
  dropAmbiguousBindings(out);
}

}  // namespace skelton::detail
