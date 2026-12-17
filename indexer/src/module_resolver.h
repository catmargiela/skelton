// Finds which project file an import specifier points to ("./utils" -> "src/utils.ts").
#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <unordered_map>

#include "module_config.h"

namespace skelton {

struct ModuleTarget {
  std::int64_t fileId = 0;
  bool inferred = false;  // true when found through a guess, not a rule of the project
};

// "a/./b/../c" -> "a/c". Returns nullopt when the path climbs above the project root.
std::optional<std::string> normalizePath(std::string_view path);

class ModuleResolver {
 public:
  ModuleResolver(std::unordered_map<std::string, std::int64_t> fileIdsByPath, const ModuleConfig& config)
      : files_(std::move(fileIdsByPath)), config_(config) {}

  // nullopt for packages (react, lodash…) and anything outside the project.
  std::optional<ModuleTarget> resolve(std::string_view fromPath, std::string_view specifier) const;

  // Python `from pkg import name` where name is a module of pkg (pkg/name.py), not a symbol.
  // nullopt for languages where an imported name is never a module.
  std::optional<ModuleTarget> submodule(std::string_view fromPath, std::string_view specifier,
                                        std::string_view name) const;

 private:
  std::optional<std::int64_t> findFile(const std::string& base) const;
  std::optional<std::int64_t> findFile(const std::string& dir, std::string_view relative) const;
  std::optional<ModuleTarget> viaConfig(std::string_view fromPath, std::string_view specifier) const;
  std::optional<ModuleTarget> viaPackage(std::string_view specifier) const;
  std::optional<ModuleTarget> guess(std::string_view specifier) const;
  std::optional<std::int64_t> findPython(const std::string& base) const;
  std::optional<ModuleTarget> resolvePython(std::string_view fromPath, std::string_view specifier) const;
  std::unordered_map<std::string, std::int64_t> files_;
  const ModuleConfig& config_;
};

}  // namespace skelton
