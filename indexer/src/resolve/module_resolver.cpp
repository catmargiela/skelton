#include "resolve/module_resolver.h"

#include <tuple>
#include <vector>

#include "util/text_utils.h"

namespace skelton {

namespace {

constexpr std::string_view kExtensions[] = {".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"};

bool isPythonPath(std::string_view path) { return endsWith(path, ".py"); }

std::string_view dirName(std::string_view path) {
  const auto slash = path.rfind('/');
  return slash == std::string_view::npos ? std::string_view() : path.substr(0, slash);
}

}  // namespace

bool sharesFolderScope(std::string_view path) { return endsWith(path, ".go"); }

std::string_view folderOf(std::string_view path) { return dirName(path); }

bool usesNamespaces(std::string_view path) {
  return endsWith(path, ".java") || endsWith(path, ".kt") || endsWith(path, ".kts") || endsWith(path, ".cs") ||
         endsWith(path, ".php");
}

std::optional<std::string> normalizePath(std::string_view path) {
  std::vector<std::string_view> parts;
  std::size_t start = 0;
  while (start <= path.size()) {
    const auto end = path.find('/', start);
    const std::string_view part = path.substr(start, end == std::string_view::npos ? path.npos : end - start);
    start = end == std::string_view::npos ? path.size() + 1 : end + 1;
    if (part.empty() || part == ".") continue;
    if (part == "..") {
      if (parts.empty()) return std::nullopt;
      parts.pop_back();
      continue;
    }
    parts.push_back(part);
  }
  std::string out;
  for (const auto part : parts) {
    if (!out.empty()) out.push_back('/');
    out.append(part);
  }
  return out;
}

std::optional<std::int64_t> ModuleResolver::findFile(const std::string& base) const {
  if (auto it = files_.find(base); it != files_.end()) return it->second;
  // TypeScript ESM style: "./utils.js" in the source refers to utils.ts.
  for (std::string_view jsExt : {".js", ".jsx", ".mjs", ".cjs"}) {
    if (!endsWith(base, jsExt)) continue;
    const std::string stem = base.substr(0, base.size() - jsExt.size());
    for (std::string_view tsExt : {".ts", ".tsx", ".mts", ".cts"}) {
      if (auto it = files_.find(stem + std::string(tsExt)); it != files_.end()) return it->second;
    }
  }
  for (std::string_view ext : kExtensions) {
    if (auto it = files_.find(base + std::string(ext)); it != files_.end()) return it->second;
  }
  for (std::string_view ext : kExtensions) {
    const std::string index = (base.empty() ? std::string("index") : base + "/index") + std::string(ext);
    if (auto it = files_.find(index); it != files_.end()) return it->second;
  }
  return std::nullopt;
}

std::optional<std::int64_t> ModuleResolver::findFile(const std::string& dir, std::string_view relative) const {
  const auto path = normalizePath(dir.empty() ? std::string(relative) : dir + "/" + std::string(relative));
  return path ? findFile(*path) : std::nullopt;
}

// tsconfig "paths" (the pattern with the longest prefix wins, as in TypeScript), then "baseUrl".
std::optional<ModuleTarget> ModuleResolver::viaConfig(std::string_view fromPath, std::string_view specifier) const {
  const ConfigScope* scope = nullptr;
  for (const auto& s : config_.scopes) {  // deepest folders first
    if (s.dir.empty() || startsWith(fromPath, s.dir + "/")) {
      scope = &s;
      break;
    }
  }
  if (!scope) return std::nullopt;
  const PathAlias* best = nullptr;
  std::string_view star;
  for (const auto& alias : scope->paths) {
    const bool matches =
        alias.wildcard
            ? specifier.size() >= alias.prefix.size() + alias.suffix.size() && startsWith(specifier, alias.prefix) &&
                  endsWith(specifier, alias.suffix)
            : specifier == alias.prefix;
    if (!matches || (best && best->prefix.size() >= alias.prefix.size())) continue;
    best = &alias;
    star = alias.wildcard ? specifier.substr(alias.prefix.size(),
                                             specifier.size() - alias.prefix.size() - alias.suffix.size())
                          : std::string_view();
  }
  if (best) {
    for (const auto& target : best->targets) {
      std::string path = target;
      if (const auto at = path.find('*'); at != std::string::npos) path.replace(at, 1, star);
      if (auto id = findFile("", path)) return ModuleTarget{*id, false};
    }
  }
  if (scope->hasBaseUrl) {
    if (auto id = findFile(scope->baseUrl, specifier)) return ModuleTarget{*id, false};
  }
  return std::nullopt;
}

// A package of the project itself (monorepo): "@acme/ui" or "@acme/ui/button".
std::optional<ModuleTarget> ModuleResolver::viaPackage(std::string_view specifier) const {
  std::size_t nameEnd = specifier.find('/');
  if (startsWith(specifier, "@") && nameEnd != std::string_view::npos) nameEnd = specifier.find('/', nameEnd + 1);
  const std::string name(specifier.substr(0, nameEnd));
  const auto it = config_.packages.find(name);
  if (it == config_.packages.end()) return std::nullopt;
  const LocalPackage& pkg = it->second;
  const std::string_view sub = nameEnd == std::string_view::npos ? std::string_view() : specifier.substr(nameEnd + 1);
  if (!sub.empty()) {
    for (const auto& [pattern, targets] : pkg.subpaths) {  // "exports": { "./*": "./src/*.js" }
      const auto star = pattern.find('*');
      const bool matches = star == std::string::npos
                               ? sub == pattern
                               : sub.size() >= pattern.size() - 1 && startsWith(sub, pattern.substr(0, star)) &&
                                     endsWith(sub, pattern.substr(star + 1));
      if (!matches) continue;
      const std::string_view part =
          star == std::string::npos ? std::string_view() : sub.substr(star, sub.size() - (pattern.size() - 1));
      for (std::string target : targets) {
        if (const auto at = target.find('*'); at != std::string::npos) target.replace(at, 1, part);
        if (auto id = findFile(target)) return ModuleTarget{*id, false};
      }
    }
    if (auto id = findFile(pkg.dir, sub)) return ModuleTarget{*id, false};
    if (auto id = findFile(pkg.dir, "src/" + std::string(sub))) return ModuleTarget{*id, true};
    return std::nullopt;
  }
  for (const auto& entry : pkg.entries) {
    if (auto id = findFile(entry)) return ModuleTarget{*id, false};
  }
  // Entries often name built files (dist/index.js) whose source is in src/: a likely guess.
  const std::string prefix = pkg.dir.empty() ? "" : pkg.dir + "/";
  for (const auto& entry : pkg.entries) {
    for (std::string_view built : {"dist/", "build/", "lib/", "out/", "esm/", "cjs/"}) {
      if (!startsWith(entry, prefix + std::string(built))) continue;
      const std::string source = prefix + "src/" + entry.substr(prefix.size() + built.size());
      if (auto id = findFile(source)) return ModuleTarget{*id, true};
    }
  }
  for (std::string_view fallback : {"src", ""}) {
    if (auto id = findFile(pkg.dir, fallback.empty() ? std::string_view(".") : fallback)) return ModuleTarget{*id, true};
  }
  return std::nullopt;
}

// Without a rule from the project: common aliases ("@/lib/x", "~/lib/x") and baseUrl-like
// imports ("components/Button"). Guesses, marked inferred.
std::optional<ModuleTarget> ModuleResolver::guess(std::string_view specifier) const {
  std::string_view rest;
  if (startsWith(specifier, "@/") || startsWith(specifier, "~/")) {
    rest = specifier.substr(2);
  } else if (specifier.find('/') != std::string_view::npos && specifier.front() != '@') {
    rest = specifier;
  } else {
    return std::nullopt;  // a package: react, lodash, @scope/pkg…
  }
  for (std::string_view prefix : {"src/", ""}) {
    if (auto id = findFile(std::string(prefix.empty() ? "" : "src"), rest)) return ModuleTarget{*id, true};
  }
  return std::nullopt;
}

ModuleResolver::ModuleResolver(std::unordered_map<std::string, std::int64_t> fileIdsByPath, const ModuleConfig& config)
    : files_(std::move(fileIdsByPath)), config_(config) {
  // A Go package is a folder. Its imports link to one file: the one named like the folder
  // (http/http.go), else the first one by name; test files only when there is nothing else.
  std::unordered_map<std::string, std::string> chosen;
  for (const auto& [path, id] : files_) {
    if (!endsWith(path, ".go")) continue;
    const std::string dir(dirName(path));
    const std::string_view base = std::string_view(path).substr(dir.empty() ? 0 : dir.size() + 1);
    const std::string folder = dir.substr(dir.rfind('/') == std::string::npos ? 0 : dir.rfind('/') + 1);
    auto rank = [&](std::string_view p, std::string_view b) {
      const bool test = endsWith(p, "_test.go");
      const bool named = b.substr(0, b.size() - 3) == folder;
      return std::tuple{test, !named, std::string(p)};
    };
    auto [it, added] = chosen.try_emplace(dir, path);
    if (!added) {
      const std::string& current = it->second;
      const std::string_view currentBase = std::string_view(current).substr(dir.empty() ? 0 : dir.size() + 1);
      if (rank(path, base) < rank(current, currentBase)) it->second = path;
    }
  }
  for (const auto& [dir, path] : chosen) goPackages_.emplace(dir, files_.at(path));
}

// "github.com/acme/app/internal/store" -> the folder internal/store of the go.mod "github.com/acme/app".
std::optional<ModuleTarget> ModuleResolver::resolveGo(std::string_view specifier) const {
  for (const auto& mod : config_.goModules) {
    if (!startsWith(specifier, mod.path)) continue;
    std::string_view rest = specifier.substr(mod.path.size());
    if (!rest.empty() && rest.front() != '/') continue;  // github.com/acme/application is not github.com/acme/app
    if (!rest.empty()) rest.remove_prefix(1);
    std::string dir = mod.dir;
    if (!rest.empty()) dir = dir.empty() ? std::string(rest) : dir + "/" + std::string(rest);
    if (auto it = goPackages_.find(dir); it != goPackages_.end()) return ModuleTarget{it->second, false};
    return std::nullopt;
  }
  return std::nullopt;
}

// The folder `crate::` starts from: src/ of the nearest Cargo.toml above the file.
// Usually src/; else the nearest folder above the file holding a lib.rs or main.rs (a crate whose
// Cargo.toml names another path, like ripgrep's crates/core/main.rs).
std::string ModuleResolver::rustSourceRoot(std::string_view fromPath) const {
  std::string crateDir;
  for (const auto& crate : config_.rustCrates) {  // deepest first
    if (crate.dir.empty() || startsWith(fromPath, crate.dir + "/")) {
      crateDir = crate.dir;
      break;
    }
  }
  const std::string src = crateDir.empty() ? "src" : crateDir + "/src";
  if (startsWith(fromPath, src + "/")) return src;
  for (std::string_view dir = dirName(fromPath);; dir = dirName(dir)) {
    const std::string prefix = dir.empty() ? "" : std::string(dir) + "/";
    if (files_.count(prefix + "lib.rs") || files_.count(prefix + "main.rs")) return std::string(dir);
    if (dir.empty() || dir == crateDir) break;
  }
  return src;
}

// The file of the module whose folder is `dir`: dir.rs or dir/mod.rs (lib.rs / main.rs for the root).
std::optional<std::int64_t> ModuleResolver::rustModuleFile(const std::string& dir, const std::string& srcRoot) const {
  const std::string prefix = dir.empty() ? "" : dir + "/";
  const std::vector<std::string> candidates = dir == srcRoot
                                                  ? std::vector<std::string>{prefix + "lib.rs", prefix + "main.rs"}
                                                  : std::vector<std::string>{dir + ".rs", prefix + "mod.rs"};
  for (const auto& path : candidates) {
    if (auto it = files_.find(path); it != files_.end()) return it->second;
  }
  return std::nullopt;
}

// "crate::a::b", "self::x", "super::super::y", "other_crate::z", or "x" (a module declared next
// to this one) -> the file of that module.
std::optional<ModuleTarget> ModuleResolver::resolveRust(std::string_view fromPath, std::string_view specifier) const {
  std::vector<std::string> segments;
  for (std::size_t start = 0; start <= specifier.size();) {
    const auto end = specifier.find("::", start);
    segments.emplace_back(specifier.substr(start, end == std::string_view::npos ? std::string_view::npos : end - start));
    if (end == std::string_view::npos) break;
    start = end + 2;
  }
  const std::string srcRoot = rustSourceRoot(fromPath);
  // This file's module folder: a/b.rs -> a/b ; a/mod.rs, lib.rs, main.rs -> a.
  const std::string fileDir(dirName(fromPath));
  const std::string_view base = std::string_view(fromPath).substr(fileDir.empty() ? 0 : fileDir.size() + 1);
  const std::string stem(base.substr(0, base.size() - 3));
  const bool ownsFolder = stem == "mod" || stem == "lib" || stem == "main";
  std::string dir = ownsFolder ? fileDir : (fileDir.empty() ? stem : fileDir + "/" + stem);
  std::size_t i = 0;
  if (segments[0] == "crate") {
    dir = srcRoot;
    i = 1;
  } else if (segments[0] == "self") {
    i = 1;
  } else if (segments[0] == "super") {
    while (i < segments.size() && segments[i] == "super") {
      dir = std::string(dirName(dir));
      ++i;
    }
  } else {
    bool found = false;
    for (const auto& crate : config_.rustCrates) {  // another crate of the workspace
      if (crate.name.empty() || crate.name != segments[0]) continue;
      dir = crate.dir.empty() ? "src" : crate.dir + "/src";
      i = 1;
      found = true;
      break;
    }
    if (!found && !rustModuleFile(dir + "/" + segments[0], srcRoot)) return std::nullopt;  // std, serde…
  }
  for (; i < segments.size(); ++i) {
    dir += "/" + segments[i];
    if (!rustModuleFile(dir, srcRoot)) return std::nullopt;
  }
  if (auto id = rustModuleFile(dir, srcRoot)) return ModuleTarget{*id, false};
  return std::nullopt;
}

std::optional<std::int64_t> ModuleResolver::findPython(const std::string& base) const {
  for (std::string_view suffix : {".py", "/__init__.py"}) {
    if (auto it = files_.find(base + std::string(suffix)); it != files_.end()) return it->second;
  }
  return std::nullopt;
}

// "a.b" from the folders Python would search: the project root, src/, then each folder above
// the importing file (a monorepo's backend/ for "app.models"). ".x" / "..x" are relative.
std::optional<ModuleTarget> ModuleResolver::resolvePython(std::string_view fromPath, std::string_view specifier) const {
  std::size_t dots = 0;
  while (dots < specifier.size() && specifier[dots] == '.') ++dots;
  std::string rest(specifier.substr(dots));
  for (char& c : rest) {
    if (c == '.') c = '/';
  }
  if (dots > 0) {
    std::string dir(dirName(fromPath));
    for (std::size_t up = 1; up < dots; ++up) {
      if (dir.empty()) return std::nullopt;  // above the project
      dir = std::string(dirName(dir));
    }
    const std::string base = rest.empty() ? dir : (dir.empty() ? rest : dir + "/" + rest);
    if (rest.empty()) {
      if (auto it = files_.find(dir.empty() ? "__init__.py" : dir + "/__init__.py"); it != files_.end()) {
        return ModuleTarget{it->second, false};
      }
      return std::nullopt;
    }
    if (auto id = findPython(base)) return ModuleTarget{*id, false};
    return std::nullopt;
  }
  if (rest.empty()) return std::nullopt;
  std::vector<std::string> roots{"", "src"};
  for (std::string_view dir = dirName(fromPath); !dir.empty(); dir = dirName(dir)) {
    roots.insert(roots.begin() + 2, std::string(dir));  // shallowest first, after "" and src
  }
  for (const auto& root : roots) {
    if (auto id = findPython(root.empty() ? rest : root + "/" + rest)) return ModuleTarget{*id, false};
  }
  return std::nullopt;
}

std::optional<ModuleTarget> ModuleResolver::submodule(std::string_view fromPath, std::string_view specifier,
                                                      std::string_view name) const {
  if (endsWith(fromPath, ".rs")) return resolveRust(fromPath, std::string(specifier) + "::" + std::string(name));
  if (!isPythonPath(fromPath)) return std::nullopt;
  std::string joined(specifier);
  if (!endsWith(joined, ".")) joined += ".";
  return resolvePython(fromPath, joined + std::string(name));
}

std::optional<ModuleTarget> ModuleResolver::resolve(std::string_view fromPath, std::string_view specifier) const {
  if (specifier.empty() || usesNamespaces(fromPath)) return std::nullopt;  // see the resolver's namespaces
  if (isPythonPath(fromPath)) return resolvePython(fromPath, specifier);
  if (endsWith(fromPath, ".go")) return resolveGo(specifier);
  if (endsWith(fromPath, ".rs")) return resolveRust(fromPath, specifier);
  if (endsWith(fromPath, ".rb")) {  // require_relative "./x" / require "x" (from lib/, then the root)
    const std::string spec = endsWith(specifier, ".rb") ? std::string(specifier) : std::string(specifier) + ".rb";
    if (startsWith(specifier, ".")) {
      const auto path = normalizePath(std::string(dirName(fromPath)) + "/" + spec);
      if (path) {
        if (auto it = files_.find(*path); it != files_.end()) return ModuleTarget{it->second, false};
      }
      return std::nullopt;
    }
    for (std::string_view root : {"lib/", ""}) {
      if (auto it = files_.find(std::string(root) + spec); it != files_.end()) return ModuleTarget{it->second, false};
    }
    return std::nullopt;
  }
  if (startsWith(specifier, "./") || startsWith(specifier, "../") || specifier == "." || specifier == "..") {
    const auto path = normalizePath(std::string(dirName(fromPath)) + "/" + std::string(specifier));
    if (!path) return std::nullopt;
    if (auto id = findFile(*path)) return ModuleTarget{*id, false};
    return std::nullopt;
  }
  if (auto target = viaConfig(fromPath, specifier)) return target;
  if (auto target = viaPackage(specifier)) return target;
  return guess(specifier);
}

}  // namespace skelton
