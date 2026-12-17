// How a project names its modules besides relative paths: tsconfig/jsconfig "paths" and
// "baseUrl" (with "extends"), and the project's own packages (monorepo workspaces).
// Paths here are project-relative, '/' separated; "" is the project root.
#pragma once

#include <filesystem>
#include <string>
#include <unordered_map>
#include <vector>

namespace skelton {

struct PathAlias {
  std::string prefix, suffix;        // "@/*" -> prefix "@/", suffix ""; exact keys have no star
  bool wildcard = false;
  std::vector<std::string> targets;  // "src/*", project-relative
};

// One tsconfig.json or jsconfig.json: applies to the files of its folder and below.
struct ConfigScope {
  std::string dir;
  bool hasBaseUrl = false;
  std::string baseUrl;
  std::vector<PathAlias> paths;
};

// A package.json of the project with a name: `import "name/x"` reaches its folder.
struct LocalPackage {
  std::string dir;
  std::vector<std::string> entries;  // project-relative candidates for `import "name"`
  // "exports" sub-paths: "./*" -> ["packages/x/src/*.js", …] for `import "name/a"` (key without "./").
  std::vector<std::pair<std::string, std::vector<std::string>>> subpaths;
};

// A go.mod: imports starting with `path` are folders under `dir`.
struct GoModule {
  std::string dir, path;
};

// A Cargo.toml with a [package]: `crate::` in its files, and `name::` from the other crates,
// start at dir/src. The name uses '_' where Cargo.toml may have '-'.
struct RustCrate {
  std::string dir, name;
};

struct ModuleConfig {
  std::vector<ConfigScope> scopes;                      // deepest folders first
  std::unordered_map<std::string, LocalPackage> packages;
  std::vector<GoModule> goModules;                      // longest module path first
  std::vector<RustCrate> rustCrates;                    // deepest folders first
  std::string fingerprint;  // changes when any of these files change: links must be redone
};

// True for the names of the files read here (the walker collects them).
bool isModuleConfigFile(std::string_view fileName);

// `configFiles`: project-relative paths of the tsconfig/jsconfig/package.json files found.
// Unreadable or invalid files are skipped (an index with fewer links beats no index).
ModuleConfig loadModuleConfig(const std::filesystem::path& root, const std::vector<std::string>& configFiles);

}  // namespace skelton
