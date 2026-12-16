// Entry point of skelton-indexer. Reads options, runs the command, prints JSON on stdout.
#include <cstdio>
#include <filesystem>
#include <string>
#include <vector>

#include "cli_args.h"
#include "file_walker.h"
#include "ignore_rules.h"
#include "text_utils.h"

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
  if (!std::filesystem::is_directory(skelton::fromUtf8(options->root))) {
    std::fprintf(stderr, "skelton-indexer: not a folder: %s\n", options->root.c_str());
    return 2;
  }
  if (options->command == "list") return runList(*options);
  std::fprintf(stderr, "skelton-indexer: command not implemented yet: %s\n", options->command.c_str());
  return 2;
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
