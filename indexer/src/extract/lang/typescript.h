// Shared by typescript.cpp and typescript_imports.cpp. Not part of the public API.
#pragma once

#include <string>
#include <string_view>
#include <vector>

#include "extract/internal.h"

namespace skelton::detail {

// Everything a handler needs while walking one file.
struct WalkContext {
  std::string_view source;
  FileExtract& out;
  std::vector<std::string> namedExports;  // names listed in `export { a, b }`
  std::string defaultExportName;          // name in `export default a`
};

// String literal content without its quotes ("./x" -> ./x).
std::string stringLiteralValue(TSNode n, std::string_view source);

// Records import_statement / export ... from / require() / import() into ctx.out.
void handleImportStatement(TSNode node, WalkContext& ctx);
void handleExportStatement(TSNode node, WalkContext& ctx);  // only the parts that are not declarations
bool handleRequireOrDynamicImport(TSNode callNode, WalkContext& ctx);

// Adds call / new / render references made from symbol `source`.
void handleCall(TSNode node, int source, WalkContext& ctx);
void handleNew(TSNode node, int source, WalkContext& ctx);
void handleJsxElement(TSNode node, int source, WalkContext& ctx);
// extends / implements of a class or interface declaration.
void handleHeritage(TSNode declaration, int source, WalkContext& ctx);

}  // namespace skelton::detail
