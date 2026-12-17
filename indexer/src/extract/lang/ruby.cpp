// Ruby: modules (namespace), classes, methods (`def self.x` too), constants, require /
// require_relative, calls and `.new`. Ruby resolves names at run time, so conventions are:
// - a required file is a wildcard import: its classes and modules are visible;
// - a call without a receiver (`save(x)`, or a bare `validate` statement) is a call on "this";
// - `Helper.make` is a call on Helper; `Helper.new` is an instantiation of Helper; `h.run` where
//   `h = Helper.new` earlier in the method is recorded as `Helper.run`;
// - `include` / `extend` / `prepend Mod` are recorded as "implements" (mixins).
#include "extract/languages.h"

#include <unordered_map>
#include <vector>

#include "util/text_utils.h"

namespace skelton::detail {

namespace {

// "Foo", "A::B::Foo" -> "Foo"
std::string constantName(TSNode n, std::string_view source) {
  const std::string_view type = nodeType(n);
  if (type == "constant") return std::string(nodeText(n, source));
  if (type == "scope_resolution") return constantName(field(n, "name"), source);
  return {};
}

std::string stringContent(TSNode args, std::string_view source) {
  const TSNode first = namedChild(args, 0);
  if (nodeType(first) != "string") return {};
  const TSNode content = namedChild(first, 0);
  return nodeType(content) == "string_content" ? std::string(nodeText(content, source)) : std::string();
}

class RubyWalker {
 public:
  RubyWalker(std::string_view source, FileExtract& out) : src_(source), out_(out) {}

  void run(TSNode root) { statements(root, 0); }

 private:
  std::string_view src_;
  FileExtract& out_;
  std::unordered_map<std::string, std::string> locals_;  // h -> Helper in the current method

  void statements(TSNode container, int parent) {
    for (uint32_t i = 0; i < namedCount(container); ++i) statement(namedChild(container, i), parent);
  }

  void statement(TSNode n, int parent) {
    const std::string_view type = nodeType(n);
    if (type == "module" || type == "class") {
      const bool isModule = type == "module";
      const int index = addSymbol(out_, parent, isModule ? "namespace" : "class", constantName(field(n, "name"), src_),
                                  n, headerOf(n, field(n, "body"), src_), commentsAbove(n, src_), Exported::Named);
      if (!isModule) {
        const TSNode superclass = field(n, "superclass");
        const std::string base = constantName(namedChild(superclass, 0), src_);
        if (!base.empty()) out_.refs.push_back({index, "extends", base, "", startLine(superclass)});
      }
      statements(field(n, "body"), index);
    } else if (type == "method" || type == "singleton_method") {
      const TSNode body = field(n, "body");
      const int index = addSymbol(out_, parent, parent == 0 ? "function" : "method", nodeText(field(n, "name"), src_), n,
                                  headerOf(n, body, src_), commentsAbove(n, src_),
                                  parent == 0 ? Exported::Named : Exported::No);
      locals_.clear();
      walk(body, index);
      locals_.clear();
    } else if (type == "assignment" && nodeType(field(n, "left")) == "constant" && parent == 0) {
      const int index = addSymbol(out_, parent, "variable", nodeText(field(n, "left"), src_), n,
                                  headerOf(n, field(n, "right"), src_), commentsAbove(n, src_), Exported::Named);
      walk(field(n, "right"), index);
    } else if (type == "call" && mixinOrRequire(n, parent)) {
      return;
    } else {
      walk(n, parent);
    }
  }

  // require / require_relative (file level), include / extend / prepend (class level).
  bool mixinOrRequire(TSNode call, int parent) {
    if (!ts_node_is_null(field(call, "receiver"))) return false;
    const std::string_view method = nodeText(field(call, "method"), src_);
    const TSNode args = field(call, "arguments");
    if (method == "require" || method == "require_relative") {
      std::string path = stringContent(args, src_);
      if (path.empty()) return true;
      if (method == "require_relative" && !startsWith(path, ".")) path = "./" + path;
      out_.imports.push_back({path, startLine(call)});
      out_.bindings.push_back({"*", "*", path, false, startLine(call)});
      return true;
    }
    if (method == "include" || method == "extend" || method == "prepend") {
      for (uint32_t i = 0; i < namedCount(args); ++i) {
        const std::string name = constantName(namedChild(args, i), src_);
        if (!name.empty() && parent > 0) out_.refs.push_back({parent, "implements", name, "", startLine(call)});
      }
      return true;
    }
    return false;
  }

  void walk(TSNode body, int source) {
    if (ts_node_is_null(body)) return;
    std::vector<TSNode> stack{body};
    while (!stack.empty()) {
      const TSNode n = stack.back();
      stack.pop_back();
      const std::string_view type = nodeType(n);
      if (type == "call") call(n, source);
      if (type == "assignment") remember(n);
      // A bare name alone on its line is a method call without arguments (`validate`).
      if (type == "identifier" && nodeType(ts_node_parent(n)) == "body_statement" && !locals_.count(std::string(nodeText(n, src_)))) {
        out_.refs.push_back({source, "call", std::string(nodeText(n, src_)), "", startLine(n)});
      }
      if (type == "comment" || type == "method" || type == "singleton_method" || type == "class" || type == "module") {
        continue;
      }
      for (uint32_t i = namedCount(n); i-- > 0;) stack.push_back(namedChild(n, i));
    }
  }

  // h = Helper.new
  void remember(TSNode assignment) {
    const TSNode left = field(assignment, "left");
    if (nodeType(left) != "identifier") return;
    std::string type;
    const TSNode right = field(assignment, "right");
    if (nodeType(right) == "call" && nodeText(field(right, "method"), src_) == "new") {
      type = constantName(field(right, "receiver"), src_);
    }
    locals_[std::string(nodeText(left, src_))] = type;
  }

  void call(TSNode n, int source) {
    const std::string method(nodeText(field(n, "method"), src_));
    if (method.empty()) return;
    const TSNode receiver = field(n, "receiver");
    const int line = startLine(n);
    if (ts_node_is_null(receiver)) {
      out_.refs.push_back({source, "call", method, "", line});
      return;
    }
    const std::string_view type = nodeType(receiver);
    const std::string constant = constantName(receiver, src_);
    if (!constant.empty()) {
      if (method == "new") out_.refs.push_back({source, "new", constant, "", line});
      else out_.refs.push_back({source, "call", method, constant, line});
      return;
    }
    std::string object = "?";
    if (type == "self") object = "this";
    if (type == "identifier") {
      const auto it = locals_.find(std::string(nodeText(receiver, src_)));
      if (it != locals_.end() && !it->second.empty()) object = it->second;
    }
    out_.refs.push_back({source, "call", method, object, line});
  }
};

}  // namespace

void extractRuby(TSNode root, std::string_view source, FileExtract& out) { RubyWalker(source, out).run(root); }

}  // namespace skelton::detail
