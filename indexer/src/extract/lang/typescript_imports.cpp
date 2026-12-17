// TypeScript / JavaScript import/export statements and references (calls, `new`, JSX, inheritance).
#include <cctype>

#include "extract/lang/typescript.h"

namespace skelton::detail {

namespace {

// Name (and owning object) of something referenced by a type or an expression:
// Foo -> {"Foo", ""}, ns.Foo -> {"Foo", "ns"}, Foo<T> -> {"Foo", ""}.
struct RefName {
  std::string name;
  std::string objectName;
};

RefName objectOf(TSNode object, std::string_view source) {
  const std::string_view type = nodeType(object);
  if (type == "identifier") return {"", std::string(nodeText(object, source))};
  if (type == "this") return {"", "this"};
  return {"", "?"};
}

RefName refNameOf(TSNode n, std::string_view source) {
  const std::string_view type = nodeType(n);
  if (type == "identifier" || type == "type_identifier") return {std::string(nodeText(n, source)), ""};
  if (type == "member_expression") {
    RefName r = objectOf(field(n, "object"), source);
    r.name = std::string(nodeText(field(n, "property"), source));
    return r;
  }
  if (type == "nested_type_identifier") {
    return {std::string(nodeText(field(n, "name"), source)), std::string(nodeText(field(n, "module"), source))};
  }
  if (type == "generic_type") return refNameOf(field(n, "name"), source);
  return {};
}

void addRef(WalkContext& ctx, int source, std::string kind, RefName r, int line) {
  if (r.name.empty()) return;
  ctx.out.refs.push_back({source, std::move(kind), std::move(r.name), std::move(r.objectName), line});
}

void addHeritageRefs(TSNode clause, std::string_view kind, int source, WalkContext& ctx) {
  const uint32_t count = ts_node_named_child_count(clause);
  for (uint32_t i = 0; i < count; ++i) {
    const TSNode child = ts_node_named_child(clause, i);
    addRef(ctx, source, std::string(kind), refNameOf(child, ctx.source), startLine(child));
  }
}

void addImportSpec(WalkContext& ctx, std::string specifier, int line) {
  if (!specifier.empty()) ctx.out.imports.push_back({std::move(specifier), line});
}

void handleImportClause(TSNode clause, const std::string& specifier, int line, WalkContext& ctx) {
  const uint32_t count = ts_node_named_child_count(clause);
  for (uint32_t i = 0; i < count; ++i) {
    const TSNode child = ts_node_named_child(clause, i);
    const std::string_view type = nodeType(child);
    if (type == "identifier") {  // import Foo from "x"
      ctx.out.bindings.push_back({std::string(nodeText(child, ctx.source)), "default", specifier, false, line});
    } else if (type == "namespace_import") {  // import * as ns from "x"
      const TSNode id = ts_node_named_child(child, 0);
      ctx.out.bindings.push_back({std::string(nodeText(id, ctx.source)), "*", specifier, false, line});
    } else if (type == "named_imports") {  // import { a, b as c } from "x"
      const uint32_t n = ts_node_named_child_count(child);
      for (uint32_t j = 0; j < n; ++j) {
        const TSNode spec = ts_node_named_child(child, j);
        if (nodeType(spec) != "import_specifier") continue;
        const TSNode name = field(spec, "name");
        if (nodeType(name) != "identifier") continue;  // `import { "a-b" as x }`: rare, skipped
        const TSNode alias = field(spec, "alias");
        const std::string imported(nodeText(name, ctx.source));
        const std::string local = ts_node_is_null(alias) ? imported : std::string(nodeText(alias, ctx.source));
        ctx.out.bindings.push_back({local, imported, specifier, false, line});
      }
    }
  }
}

}  // namespace

std::string stringLiteralValue(TSNode n, std::string_view source) {
  const std::string_view text = nodeText(n, source);
  if (text.size() < 2) return {};
  const char q = text.front();
  if ((q != '"' && q != '\'' && q != '`') || text.back() != q) return {};
  return std::string(text.substr(1, text.size() - 2));
}

void handleImportStatement(TSNode node, WalkContext& ctx) {
  const int line = startLine(node);
  const uint32_t count = ts_node_named_child_count(node);
  // TypeScript `import x = require("y")`.
  for (uint32_t i = 0; i < count; ++i) {
    const TSNode child = ts_node_named_child(node, i);
    if (nodeType(child) != "import_require_clause") continue;
    const std::string specifier = stringLiteralValue(field(child, "source"), ctx.source);
    const TSNode id = ts_node_named_child(child, 0);
    if (!specifier.empty() && nodeType(id) == "identifier") {
      ctx.out.bindings.push_back({std::string(nodeText(id, ctx.source)), "*", specifier, false, line});
      addImportSpec(ctx, specifier, line);
    }
    return;
  }
  const std::string specifier = stringLiteralValue(field(node, "source"), ctx.source);
  if (specifier.empty()) return;
  addImportSpec(ctx, specifier, line);
  for (uint32_t i = 0; i < count; ++i) {
    const TSNode child = ts_node_named_child(node, i);
    if (nodeType(child) == "import_clause") handleImportClause(child, specifier, line, ctx);
  }
}

void handleExportStatement(TSNode node, WalkContext& ctx) {
  const int line = startLine(node);
  const std::string specifier = stringLiteralValue(field(node, "source"), ctx.source);
  if (!specifier.empty()) addImportSpec(ctx, specifier, line);

  const TSNode value = field(node, "value");  // export default <expression>
  if (!ts_node_is_null(value) && nodeType(value) == "identifier") {
    ctx.defaultExportName = std::string(nodeText(value, ctx.source));
  }

  bool hasClause = false;
  const uint32_t count = ts_node_named_child_count(node);
  for (uint32_t i = 0; i < count; ++i) {
    const TSNode child = ts_node_named_child(node, i);
    const std::string_view type = nodeType(child);
    if (type == "namespace_export" && !specifier.empty()) {  // export * as ns from "x"
      hasClause = true;
      const TSNode id = ts_node_named_child(child, 0);
      ctx.out.bindings.push_back({std::string(nodeText(id, ctx.source)), "*", specifier, true, line});
    }
    if (type != "export_clause") continue;
    hasClause = true;
    const uint32_t n = ts_node_named_child_count(child);
    for (uint32_t j = 0; j < n; ++j) {
      const TSNode spec = ts_node_named_child(child, j);
      if (nodeType(spec) != "export_specifier") continue;
      const std::string name(nodeText(field(spec, "name"), ctx.source));
      const TSNode alias = field(spec, "alias");
      const std::string exportedAs = ts_node_is_null(alias) ? name : std::string(nodeText(alias, ctx.source));
      if (specifier.empty()) {
        ctx.namedExports.push_back(name);  // export { a } : a is defined in this file
      } else {
        ctx.out.bindings.push_back({exportedAs, name, specifier, true, line});
      }
    }
  }
  if (!specifier.empty() && !hasClause) {  // export * from "x"
    ctx.out.bindings.push_back({"*", "*", specifier, true, line});
  }
}

bool handleRequireOrDynamicImport(TSNode callNode, WalkContext& ctx) {
  const TSNode fn = field(callNode, "function");
  const std::string_view type = nodeType(fn);
  const bool isImport = type == "import";
  const bool isRequire = type == "identifier" && nodeText(fn, ctx.source) == "require";
  if (!isImport && !isRequire) return false;
  const TSNode args = field(callNode, "arguments");
  if (ts_node_named_child_count(args) == 0) return true;
  const TSNode first = ts_node_named_child(args, 0);
  if (nodeType(first) == "string") addImportSpec(ctx, stringLiteralValue(first, ctx.source), startLine(callNode));
  return true;
}

void handleCall(TSNode node, int source, WalkContext& ctx) {
  if (handleRequireOrDynamicImport(node, ctx)) return;
  const TSNode fn = field(node, "function");
  const std::string_view type = nodeType(fn);
  if (type == "identifier" || type == "member_expression") {
    addRef(ctx, source, "call", refNameOf(fn, ctx.source), startLine(node));
  }
}

void handleNew(TSNode node, int source, WalkContext& ctx) {
  addRef(ctx, source, "new", refNameOf(field(node, "constructor"), ctx.source), startLine(node));
}

void handleJsxElement(TSNode node, int source, WalkContext& ctx) {
  const TSNode name = field(node, "name");
  RefName r = refNameOf(name, ctx.source);
  if (nodeType(name) == "nested_identifier") {  // <Foo.Bar> in some grammar versions
    const uint32_t n = ts_node_named_child_count(name);
    if (n > 0) r = {std::string(nodeText(ts_node_named_child(name, n - 1), ctx.source)), "?"};
  }
  // Lowercase names are HTML tags (<div>), not components.
  if (r.name.empty() || !std::isupper(static_cast<unsigned char>(r.name[0]))) return;
  addRef(ctx, source, "render", std::move(r), startLine(node));
}

void handleHeritage(TSNode declaration, int source, WalkContext& ctx) {
  const uint32_t count = ts_node_named_child_count(declaration);
  for (uint32_t i = 0; i < count; ++i) {
    const TSNode child = ts_node_named_child(declaration, i);
    const std::string_view type = nodeType(child);
    if (type == "extends_type_clause") {  // interface A extends B, C
      addHeritageRefs(child, "extends", source, ctx);
    } else if (type == "class_heritage") {
      const uint32_t n = ts_node_named_child_count(child);
      for (uint32_t j = 0; j < n; ++j) {
        const TSNode clause = ts_node_named_child(child, j);
        const std::string_view clauseType = nodeType(clause);
        if (clauseType == "extends_clause") {
          addRef(ctx, source, "extends", refNameOf(field(clause, "value"), ctx.source), startLine(clause));
        } else if (clauseType == "implements_clause") {
          addHeritageRefs(clause, "implements", source, ctx);
        } else {  // JavaScript: class_heritage holds the expression directly
          addRef(ctx, source, "extends", refNameOf(clause, ctx.source), startLine(clause));
        }
      }
    }
  }
}

}  // namespace skelton::detail
