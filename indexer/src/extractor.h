// Turns one source file into symbols (functions, classes…) and raw references
// (calls, imports, inheritance). References are resolved later, across files, by the resolver.
#pragma once

#include <string>
#include <string_view>
#include <vector>

namespace skelton {

// Bump when the extractor finds different things in the same source (new symbol kinds,
// signature format…): every file is then parsed again once, even if unchanged.
constexpr int kExtractorVersion = 3;

enum class Exported { No = 0, Named = 1, Default = 2 };

struct Symbol {
  int parent = -1;           // index in FileExtract::symbols; -1 only for the file symbol
  std::string kind;          // file, function, method, class, interface, type, enum, variable
  std::string name;
  std::string qualifiedName; // e.g. "UserService.getUser"
  std::string signature;     // declaration up to its body, on one line
  std::string doc;           // comment just above the declaration
  int startLine = 0, endLine = 0;  // 1-based, inclusive
  Exported exported = Exported::No;
};

struct Reference {
  int source = 0;          // symbol that contains the reference
  std::string kind;        // call, new, render, extends, implements
  std::string name;        // called / extended name
  std::string objectName;  // "a" in a.b(), "this", "?" for any other object, "" for a plain call
  int line = 0;
};

// One name brought into the file by an import (or forwarded by a re-export).
struct ImportBinding {
  std::string localName;     // name used in this file ("*" for `export * from`)
  std::string importedName;  // name in the other file: a name, "default" or "*"
  std::string specifier;     // "./utils", "react"…
  bool reExport = false;     // `export { a } from "./x"` / `export * from "./x"`
  int line = 0;
};

struct ImportSpec {
  std::string specifier;
  int line = 0;
};

struct FileExtract {
  std::vector<Symbol> symbols;  // symbols[0] is the file itself
  std::vector<Reference> refs;
  std::vector<ImportBinding> bindings;
  std::vector<ImportSpec> imports;  // every module this file depends on
  bool hasSyntaxErrors = false;
};

// Thread-compatible: give each thread its own Extractor.
class Extractor {
 public:
  Extractor();
  ~Extractor();
  Extractor(const Extractor&) = delete;
  Extractor& operator=(const Extractor&) = delete;

  // language: a name returned by languageForPath() ("typescript", "python"…).
  FileExtract extract(std::string_view relPath, std::string_view language, std::string_view source);

 private:
  struct Impl;
  Impl* impl_;
};

}  // namespace skelton
