#include "module_resolver.h"

#include <vector>

#include "text_utils.h"

namespace skelton {

namespace {

constexpr std::string_view kExtensions[] = {".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"};

std::string_view dirName(std::string_view path) {
  const auto slash = path.rfind('/');
  return slash == std::string_view::npos ? std::string_view() : path.substr(0, slash);
}

}  // namespace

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

std::optional<ModuleTarget> ModuleResolver::resolve(std::string_view fromPath, std::string_view specifier) const {
  if (specifier.empty()) return std::nullopt;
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
