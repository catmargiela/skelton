// Lists the source files of a project, skipping ignored folders.
#pragma once

#include <cstdint>
#include <filesystem>
#include <stdexcept>
#include <string>
#include <vector>

#include "ignore_rules.h"

namespace skelton {

struct SourceFile {
  std::string relPath;             // UTF-8, '/' separators, relative to the root
  std::filesystem::path absPath;
  std::string language;            // "typescript", "tsx" or "javascript"
  std::int64_t size = 0;
  std::int64_t mtime = 0;          // raw file-clock ticks; only compared on the same machine
};

// Language name for a file, or "" when the file is not supported.
std::string languageForPath(std::string_view relPath);

class WalkError : public std::runtime_error {
 public:
  using std::runtime_error::runtime_error;
};

// Throws WalkError if the folder cannot be fully read.
// `configFiles`, when given, receives the module configuration files met on the way
// (tsconfig.json, jsconfig.json, package.json), project-relative.
std::vector<SourceFile> walkProject(const std::filesystem::path& root, const IgnoreRules& rules,
                                    std::vector<std::string>* configFiles = nullptr);

}  // namespace skelton
