// Finds which project file an import specifier points to ("./utils" -> "src/utils.ts").
#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <unordered_map>

namespace skelton {

struct ModuleTarget {
  std::int64_t fileId = 0;
  bool inferred = false;  // true when found through a guess (path alias like "@/…")
};

// "a/./b/../c" -> "a/c". Returns nullopt when the path climbs above the project root.
std::optional<std::string> normalizePath(std::string_view path);

class ModuleResolver {
 public:
  explicit ModuleResolver(std::unordered_map<std::string, std::int64_t> fileIdsByPath)
      : files_(std::move(fileIdsByPath)) {}

  // nullopt for packages (react, lodash…) and anything outside the project.
  std::optional<ModuleTarget> resolve(std::string_view fromPath, std::string_view specifier) const;

 private:
  std::optional<std::int64_t> findFile(const std::string& base) const;
  std::unordered_map<std::string, std::int64_t> files_;
};

}  // namespace skelton
