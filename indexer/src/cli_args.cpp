#include "cli_args.h"

#include <charconv>

namespace skelton {

const char* usageText() {
  return "Usage: skelton-indexer <command> [options]\n"
         "\n"
         "Commands:\n"
         "  index [root]      Index the project and write <root>/.skelton/graph.db\n"
         "  list [root]       Print the files that would be indexed\n"
         "  extract <file>    Print what the parser finds in one file (debugging)\n"
         "  version           Print the version\n"
         "\n"
         "Options:\n"
         "  --db <path>       Database file (default: <root>/.skelton/graph.db)\n"
         "  --exclude-tests   Skip test files and test folders\n"
         "  --threads <n>     Parser threads (default: one per CPU core)\n"
         "  --progress        Report progress on stderr: progress <phase> <done> <total>\n";
}

std::optional<Options> parseArgs(const std::vector<std::string>& args, std::string& error) {
  Options options;
  if (args.empty()) {
    options.command = "help";
    return options;
  }
  options.command = args[0];
  if (options.command == "--help" || options.command == "-h") options.command = "help";
  if (options.command == "--version") options.command = "version";
  if (options.command != "index" && options.command != "list" && options.command != "extract" &&
      options.command != "version" && options.command != "help") {
    error = "unknown command: " + options.command;
    return std::nullopt;
  }

  bool rootSeen = false;
  for (std::size_t i = 1; i < args.size(); ++i) {
    const std::string& arg = args[i];
    const bool hasValue = i + 1 < args.size();
    if (arg == "--progress") {
      options.progress = true;
    } else if (arg == "--exclude-tests") {
      options.excludeTests = true;
    } else if (arg == "--db") {
      if (!hasValue) { error = "--db needs a path"; return std::nullopt; }
      options.dbPath = args[++i];
    } else if (arg == "--threads") {
      if (!hasValue) { error = "--threads needs a number"; return std::nullopt; }
      const std::string& value = args[++i];
      unsigned n = 0;
      const auto [ptr, ec] = std::from_chars(value.data(), value.data() + value.size(), n);
      if (ec != std::errc() || ptr != value.data() + value.size() || n == 0 || n > 256) {
        error = "--threads must be a number between 1 and 256";
        return std::nullopt;
      }
      options.threads = n;
    } else if (!arg.empty() && arg[0] == '-') {
      error = "unknown option: " + arg;
      return std::nullopt;
    } else if (!rootSeen) {
      options.root = arg;
      rootSeen = true;
    } else {
      error = "unexpected argument: " + arg;
      return std::nullopt;
    }
  }
  return options;
}

}  // namespace skelton
