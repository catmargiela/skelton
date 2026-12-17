// Walks the tree-sitter syntax tree of one file and records its symbols.
// Imports and references are delegated to extractor_imports.cpp.
#include "extractor.h"

#include <utility>
#include <vector>

#include "extractor_internal.h"
#include "extractor_languages.h"
#include "text_utils.h"

extern "C" {
const TSLanguage* tree_sitter_typescript();
const TSLanguage* tree_sitter_tsx();
const TSLanguage* tree_sitter_javascript();
const TSLanguage* tree_sitter_python();
const TSLanguage* tree_sitter_go();
const TSLanguage* tree_sitter_rust();
const TSLanguage* tree_sitter_java();
const TSLanguage* tree_sitter_c_sharp();
const TSLanguage* tree_sitter_kotlin();
const TSLanguage* tree_sitter_php();
const TSLanguage* tree_sitter_ruby();
}

namespace skelton {

using namespace detail;

namespace {

constexpr std::size_t kMaxSignatureBytes = 200;
constexpr std::size_t kMaxDocBytes = 300;

// Text of a comment without its markers: "/** Adds two numbers. */" -> "Adds two numbers."
std::string cleanComment(std::string_view text) {
  std::string out;
  out.reserve(text.size());
  bool lineStart = true;
  for (std::size_t i = 0; i < text.size(); ++i) {
    const char c = text[i];
    if (c == '\n') { lineStart = true; out.push_back(' '); continue; }
    if (lineStart && (c == ' ' || c == '\t')) continue;
    if (lineStart && (c == '*' || c == '/')) continue;  // "/**", " * ", "//"
    lineStart = false;
    if (c == '*' && i + 1 < text.size() && text[i + 1] == '/') break;  // closing "*/"
    out.push_back(c);
  }
  return truncateUtf8(collapseWhitespace(out), kMaxDocBytes);
}

// Comment(s) placed right above a declaration (or above its `export` statement).
std::string docFor(TSNode decl, std::string_view source) {
  TSNode anchor = decl;
  const TSNode parent = ts_node_parent(decl);
  if (!ts_node_is_null(parent) && nodeType(parent) == "export_statement") anchor = parent;
  if (nodeType(anchor) == "variable_declarator") {
    const TSNode declaration = ts_node_parent(anchor);  // lexical_declaration
    if (!ts_node_is_null(declaration)) anchor = declaration;
    const TSNode outer = ts_node_parent(anchor);
    if (!ts_node_is_null(outer) && nodeType(outer) == "export_statement") anchor = outer;
  }
  const TSNode prev = ts_node_prev_sibling(anchor);
  if (ts_node_is_null(prev) || nodeType(prev) != "comment") return {};
  if (endLine(prev) < startLine(anchor) - 1) return {};  // blank line in between: not attached
  return cleanComment(nodeText(prev, source));
}

// Declaration text up to its body: "function add(a: number, b: number): number".
std::string signatureFor(TSNode decl, TSNode body, std::string_view source, std::string_view prefix = {}) {
  std::string_view text = nodeText(decl, source);
  if (!ts_node_is_null(body) && ts_node_start_byte(body) > ts_node_start_byte(decl)) {
    text = text.substr(0, ts_node_start_byte(body) - ts_node_start_byte(decl));
  }
  std::string sig = collapseWhitespace(stripComments(text));
  // "const f = (a) =>" -> "const f = (a)" ; "const x =" -> "const x". A '>' alone (generics) is kept.
  auto trimEnd = [&sig] { while (!sig.empty() && (sig.back() == ' ' || sig.back() == '{')) sig.pop_back(); };
  trimEnd();
  if (endsWith(sig, "=>")) sig.resize(sig.size() - 2);
  trimEnd();
  if (endsWith(sig, "=")) sig.pop_back();
  trimEnd();
  if (!prefix.empty()) sig = std::string(prefix) + " " + sig;
  return truncateUtf8(sig, kMaxSignatureBytes);
}

bool isFunctionNode(TSNode n) {
  const std::string_view t = nodeType(n);
  return t == "arrow_function" || t == "function_expression" || t == "function" || t == "generator_function";
}

// For `memo(() => …)` / `forwardRef(function (…) {…})`, the wrapped function; otherwise null.
TSNode wrappedFunction(TSNode value, std::string_view source) {
  if (nodeType(value) != "call_expression") return TSNode{};
  const TSNode fn = field(value, "function");
  std::string_view callee = nodeText(fn, source);
  if (nodeType(fn) == "member_expression") callee = nodeText(field(fn, "property"), source);
  if (callee != "memo" && callee != "forwardRef") return TSNode{};
  const TSNode args = field(value, "arguments");
  const uint32_t n = ts_node_named_child_count(args);
  for (uint32_t i = 0; i < n; ++i) {
    const TSNode arg = ts_node_named_child(args, i);
    if (isFunctionNode(arg)) return arg;
  }
  return TSNode{};
}

// True for `const x = …` written directly in the file (possibly after `export`).
bool isModuleLevel(TSNode declaration) {
  if (ts_node_is_null(declaration)) return false;
  TSNode parent = ts_node_parent(declaration);
  if (nodeType(parent) == "export_statement") parent = ts_node_parent(parent);
  return nodeType(parent) == "program";
}

struct Frame {
  TSNode node;
  int parent;         // index of the enclosing symbol
  Exported exported;  // set on the children of an export statement
};

class Walker {
 public:
  Walker(WalkContext& ctx) : ctx_(ctx) {}

  void run(TSNode root) {
    std::vector<Frame> stack{{root, 0, Exported::No}};
    while (!stack.empty()) {
      const Frame frame = stack.back();
      stack.pop_back();
      int childParent = frame.parent;
      if (!visit(frame, childParent)) continue;
      const std::string_view type = nodeType(frame.node);
      Exported childExported = Exported::No;
      if (type == "export_statement") {
        childExported = startsWith(nodeText(frame.node, ctx_.source), "export default") ? Exported::Default
                                                                                        : Exported::Named;
      } else if (type == "lexical_declaration" || type == "variable_declaration") {
        childExported = frame.exported;
      }
      // Push in reverse so children are visited in source order.
      for (uint32_t i = ts_node_named_child_count(frame.node); i-- > 0;) {
        stack.push_back({ts_node_named_child(frame.node, i), childParent, childExported});
      }
    }
  }

 private:
  WalkContext& ctx_;

  int addSymbol(int parent, std::string kind, TSNode nameNode, TSNode decl, std::string signature,
                Exported exported) {
    Symbol s;
    s.parent = parent;
    s.kind = std::move(kind);
    s.name = std::string(nodeText(nameNode, ctx_.source));
    s.qualifiedName = parent > 0 ? ctx_.out.symbols[static_cast<std::size_t>(parent)].qualifiedName + "." + s.name
                                 : s.name;
    s.signature = std::move(signature);
    s.doc = docFor(decl, ctx_.source);
    s.startLine = startLine(decl);
    s.endLine = endLine(decl);
    s.exported = exported;
    ctx_.out.symbols.push_back(std::move(s));
    return static_cast<int>(ctx_.out.symbols.size()) - 1;
  }

  // Handles one node. Returns false to skip its children; may change their parent symbol.
  bool visit(const Frame& f, int& childParent) {
    const TSNode n = f.node;
    const std::string_view type = nodeType(n);
    const std::string_view src = ctx_.source;

    if (type == "function_declaration" || type == "generator_function_declaration") {
      childParent = addSymbol(f.parent, "function", field(n, "name"), n, signatureFor(n, field(n, "body"), src), f.exported);
    } else if (type == "class_declaration" || type == "abstract_class_declaration") {
      childParent = addSymbol(f.parent, "class", field(n, "name"), n, signatureFor(n, field(n, "body"), src), f.exported);
      handleHeritage(n, childParent, ctx_);
    } else if (type == "interface_declaration") {
      childParent = addSymbol(f.parent, "interface", field(n, "name"), n, signatureFor(n, field(n, "body"), src), f.exported);
      handleHeritage(n, childParent, ctx_);
      return false;  // members of an interface are not separate symbols
    } else if (type == "type_alias_declaration") {
      addSymbol(f.parent, "type", field(n, "name"), n, signatureFor(n, field(n, "value"), src), f.exported);
      return false;
    } else if (type == "enum_declaration") {
      addSymbol(f.parent, "enum", field(n, "name"), n, signatureFor(n, field(n, "body"), src), f.exported);
      return false;
    } else if (type == "method_definition" || type == "abstract_method_signature") {
      childParent = addSymbol(f.parent, "method", field(n, "name"), n, signatureFor(n, field(n, "body"), src), Exported::No);
    } else if (type == "public_field_definition" || type == "field_definition") {
      const TSNode value = field(n, "value");
      if (!ts_node_is_null(value) && isFunctionNode(value)) {  // handle = () => {…}
        const TSNode name = ts_node_is_null(field(n, "name")) ? field(n, "property") : field(n, "name");
        childParent = addSymbol(f.parent, "method", name, n, signatureFor(n, field(value, "body"), src), Exported::No);
      }
    } else if (type == "variable_declarator") {
      visitDeclarator(f, childParent);
    } else if (type == "import_statement") {
      handleImportStatement(n, ctx_);
      return false;
    } else if (type == "export_statement") {
      handleExportStatement(n, ctx_);
    } else if (type == "call_expression") {
      handleCall(n, f.parent, ctx_);
    } else if (type == "new_expression") {
      handleNew(n, f.parent, ctx_);
    } else if (type == "jsx_opening_element" || type == "jsx_self_closing_element") {
      handleJsxElement(n, f.parent, ctx_);
    } else if (type == "comment") {
      return false;
    }
    return true;
  }

  // const f = () => {…}  /  const Comp = memo(() => …)  /  export const config = {…}
  void visitDeclarator(const Frame& f, int& childParent) {
    const TSNode name = field(f.node, "name");
    const TSNode value = field(f.node, "value");
    if (nodeType(name) != "identifier") return;  // destructuring: no single name
    TSNode fn = ts_node_is_null(value) ? TSNode{} : (isFunctionNode(value) ? value : wrappedFunction(value, ctx_.source));
    const TSNode declaration = ts_node_parent(f.node);
    // Inside an anonymous callback at file level (describe(() => { const x … })), the nearest
    // symbol is the file, but x is a local: not worth a node.
    if (f.parent == 0 && !isModuleLevel(declaration)) return;
    const std::string keyword = ts_node_is_null(declaration)
                                    ? std::string()
                                    : std::string(nodeText(ts_node_child(declaration, 0), ctx_.source));
    if (!ts_node_is_null(fn)) {
      childParent = addSymbol(f.parent, "function", name, f.node,
                              signatureFor(f.node, field(fn, "body"), ctx_.source, keyword), f.exported);
    } else if (f.parent == 0) {  // module-level constant or variable
      childParent = addSymbol(f.parent, "variable", name, f.node,
                              signatureFor(f.node, value, ctx_.source, keyword), f.exported);
    }
  }
};

void applyExportLists(const WalkContext& ctx, FileExtract& out) {
  for (auto& s : out.symbols) {
    if (s.parent != 0) continue;
    if (!ctx.defaultExportName.empty() && s.name == ctx.defaultExportName) s.exported = Exported::Default;
    for (const auto& name : ctx.namedExports) {
      if (s.name == name && s.exported == Exported::No) s.exported = Exported::Named;
    }
  }
}

std::string_view baseName(std::string_view relPath) {
  const auto slash = relPath.rfind('/');
  return slash == std::string_view::npos ? relPath : relPath.substr(slash + 1);
}

}  // namespace

struct Extractor::Impl {
  TSParser* parser = ts_parser_new();
  ~Impl() { ts_parser_delete(parser); }
};

Extractor::Extractor() : impl_(new Impl) {}
Extractor::~Extractor() { delete impl_; }

FileExtract Extractor::extract(std::string_view relPath, std::string_view language, std::string_view source) {
  FileExtract out;
  Symbol file;
  file.kind = "file";
  file.name = std::string(baseName(relPath));
  file.qualifiedName = std::string(relPath);
  file.startLine = 1;
  file.endLine = countLines(source);
  out.symbols.push_back(std::move(file));

  const TSLanguage* lang = language == "tsx"          ? tree_sitter_tsx()
                           : language == "typescript" ? tree_sitter_typescript()
                           : language == "python"     ? tree_sitter_python()
                           : language == "go"         ? tree_sitter_go()
                           : language == "rust"       ? tree_sitter_rust()
                           : language == "java"       ? tree_sitter_java()
                           : language == "csharp"     ? tree_sitter_c_sharp()
                           : language == "kotlin"     ? tree_sitter_kotlin()
                           : language == "php"        ? tree_sitter_php()
                           : language == "ruby"       ? tree_sitter_ruby()
                                                      : tree_sitter_javascript();
  ts_parser_set_language(impl_->parser, lang);
  TSTree* tree = ts_parser_parse_string(impl_->parser, nullptr, source.data(), static_cast<uint32_t>(source.size()));
  if (tree == nullptr) {
    out.hasSyntaxErrors = true;
    return out;
  }
  const TSNode root = ts_tree_root_node(tree);
  out.hasSyntaxErrors = ts_node_has_error(root);

  if (language == "python") {
    extractPython(root, source, out);
  } else if (language == "go") {
    extractGo(root, source, out);
  } else if (language == "rust") {
    extractRust(root, source, out);
  } else if (language == "java") {
    extractJava(root, source, out);
  } else if (language == "csharp") {
    extractCSharp(root, source, out);
  } else if (language == "kotlin") {
    extractKotlin(root, source, out);
  } else if (language == "php") {
    extractPhp(root, source, out);
  } else if (language == "ruby") {
    extractRuby(root, source, out);
  } else {
    WalkContext ctx{source, out, {}, {}};
    Walker(ctx).run(root);
    applyExportLists(ctx, out);
  }
  ts_tree_delete(tree);
  return out;
}

}  // namespace skelton
