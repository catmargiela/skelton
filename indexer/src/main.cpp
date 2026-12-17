// Entry point of skelton-indexer. Reads options, runs the command, prints JSON on stdout.
#include <cstdio>
#include <exception>
#include <filesystem>
#include <string>
#include <vector>

#include "cli_args.h"
#include "extract/extractor.h"
#include "files/file_walker.h"
#include "files/ignore_rules.h"
#include "app/indexer.h"
#include "util/text_utils.h"

#ifdef _WIN32
#include <windows.h>
#endif

namespace {

int runList(const skelton::Options& options) {
  const auto root = skelton::fromUtf8(options.root);
  const auto rules = skelton::IgnoreRules::load(root, options.excludeTests);
  for (const auto& file : skelton::walkProject(root, rules)) {
    std::printf("%s\t%s\n", file.language.c_str(), file.relPath.c_str());
  }
  return 0;
}

const char* exportedLabel(skelton::Exported e) {
  return e == skelton::Exported::Default ? "export-default" : e == skelton::Exported::Named ? "export" : "-";
}

// Debug view of one file: symbols, imports, bindings and references, one per line.
int runExtract(const skelton::Options& options) {
  const auto path = skelton::fromUtf8(options.root);
  const std::string rel = skelton::toUtf8(path.filename());
  const std::string language = skelton::languageForPath(rel);
  const auto source = skelton::readFile(path);
  if (language.empty() || !source) {
    std::fprintf(stderr, "skelton-indexer: cannot read a supported source file: %s\n", options.root.c_str());
    return 2;
  }
  skelton::Extractor extractor;
  const auto out = extractor.extract(rel, language, *source);
  for (const auto& s : out.symbols) {
    std::printf("symbol\t%s\t%s\t%d-%d\t%s\t%s\t%s\n", s.kind.c_str(), s.qualifiedName.c_str(), s.startLine,
                s.endLine, exportedLabel(s.exported), s.signature.c_str(), s.doc.c_str());
  }
  for (const auto& i : out.imports) std::printf("import\t%s\t%d\n", i.specifier.c_str(), i.line);
  for (const auto& b : out.bindings) {
    std::printf("binding\t%s\t%s\t%s%s\n", b.localName.c_str(), b.importedName.c_str(), b.specifier.c_str(),
                b.reExport ? "\treexport" : "");
  }
  for (const auto& r : out.refs) {
    std::printf("ref\t%s\t%s\t%s\t%s\t%d\n", out.symbols[static_cast<std::size_t>(r.source)].qualifiedName.c_str(),
                r.kind.c_str(), r.objectName.c_str(), r.name.c_str(), r.line);
  }
  if (out.hasSyntaxErrors) std::printf("syntax-errors\n");
  return 0;
}

int run(const std::vector<std::string>& args) {
  std::string error;
  const auto options = skelton::parseArgs(args, error);
  if (!options) {
    std::fprintf(stderr, "skelton-indexer: %s\n\n%s", error.c_str(), skelton::usageText());
    return 2;
  }
  if (options->command == "help") {
    std::fputs(skelton::usageText(), stdout);
    return 0;
  }
  if (options->command == "version") {
    std::printf("%s\n", SKELTON_VERSION);
    return 0;
  }
  try {
    if (options->command == "extract") return runExtract(*options);
    if (!std::filesystem::is_directory(skelton::fromUtf8(options->root))) {
      std::fprintf(stderr, "skelton-indexer: not a folder: %s\n", options->root.c_str());
      return 2;
    }
    if (options->command == "list") return runList(*options);
    const auto summary = skelton::runIndex(*options);
    std::printf("%s\n", skelton::summaryToJson(summary).c_str());
    return 0;
  } catch (const std::exception& e) {
    std::fprintf(stderr, "skelton-indexer: %s\n", e.what());
    return 1;
  }
}

}  // namespace

#ifdef _WIN32
// Windows passes arguments as UTF-16: convert them to UTF-8 so accented paths work.
int wmain(int argc, wchar_t** argv) {
  SetConsoleOutputCP(CP_UTF8);
  std::vector<std::string> args;
  for (int i = 1; i < argc; ++i) {
    const int size = WideCharToMultiByte(CP_UTF8, 0, argv[i], -1, nullptr, 0, nullptr, nullptr);
    std::string arg(static_cast<std::size_t>(size > 0 ? size - 1 : 0), '\0');
    if (size > 1) WideCharToMultiByte(CP_UTF8, 0, argv[i], -1, arg.data(), size, nullptr, nullptr);
    args.push_back(std::move(arg));
  }
  return run(args);
}
#else
int main(int argc, char** argv) {
  return run(std::vector<std::string>(argv + 1, argv + argc));
}
#endif
