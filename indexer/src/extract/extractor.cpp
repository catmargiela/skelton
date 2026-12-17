// Parses one file with the grammar of its language and hands the syntax tree to that
// language's extractor (extract/lang/).
#include "extract/extractor.h"

#include <utility>
#include <vector>

#include "extract/languages.h"
#include "util/text_utils.h"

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
    extractTypeScript(root, source, out);
  }
  ts_tree_delete(tree);
  return out;
}

}  // namespace skelton
