// Command-line options of skelton-indexer.
#pragma once

#include <optional>
#include <string>
#include <vector>

namespace skelton {

struct Options {
  std::string command;      // "index", "list", "extract", "version" or "help"
  std::string root = ".";   // project folder, or the file for "extract" (UTF-8)
  std::string dbPath;       // default: <root>/.skelton/graph.db
  bool excludeTests = false;
  unsigned threads = 0;     // 0 = one per CPU core
  bool progress = false;    // report progress on stderr ("progress <phase> <done> <total>")
};

// Parses UTF-8 arguments (without the program name). On error, fills `error` and returns nothing.
std::optional<Options> parseArgs(const std::vector<std::string>& args, std::string& error);

const char* usageText();

}  // namespace skelton
