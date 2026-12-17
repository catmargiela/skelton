// Decides which folders and files the indexer skips: built-in defaults,
// the project's .gitignore and .skeltonignore (same simple syntax), and tests on request.
#pragma once

#include <filesystem>
#include <string>
#include <string_view>
#include <vector>

namespace skelton {

struct IgnorePattern {
  std::string glob;      // pattern without leading/trailing '/'
  bool anchored = false; // matches the path from the project root, not any name
  bool dirOnly = false;  // pattern ended with '/'
};

class IgnoreRules {
 public:
  // Reads .gitignore and .skeltonignore at the project root (both optional).
  static IgnoreRules load(const std::filesystem::path& root, bool excludeTests);

  // Adds patterns written in .gitignore syntax (one per line). Negations ("!x") are not supported.
  void addLines(std::string_view text);

  // relPath uses '/' separators and is relative to the project root.
  bool isIgnored(std::string_view relPath, bool isDirectory) const;

 private:
  std::vector<IgnorePattern> patterns_;
  bool excludeTests_ = false;
};

// Glob with '*' (no '/'), '**' (anything) and '?' (one character).
bool globMatch(std::string_view pattern, std::string_view text);

}  // namespace skelton
