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

std::optional<ModuleTarget> ModuleResolver::resolve(std::string_view fromPath, std::string_view specifier) const {
  if (startsWith(specifier, "./") || startsWith(specifier, "../") || specifier == "." || specifier == "..") {
    const auto path = normalizePath(std::string(dirName(fromPath)) + "/" + std::string(specifier));
    if (!path) return std::nullopt;
    if (auto id = findFile(*path)) return ModuleTarget{*id, false};
    return std::nullopt;
  }
  // Common aliases ("@/lib/x", "~/lib/x") and baseUrl imports ("components/Button").
  // tsconfig.json is not read yet, so these are guesses: marked inferred.
  std::string_view rest;
  if (startsWith(specifier, "@/") || startsWith(specifier, "~/")) {
    rest = specifier.substr(2);
  } else if (specifier.find('/') != std::string_view::npos && specifier.front() != '@') {
    rest = specifier;
  } else {
    return std::nullopt;  // a package: react, lodash, @scope/pkg…
  }
  for (std::string_view prefix : {"src/", ""}) {
    const auto path = normalizePath(std::string(prefix) + std::string(rest));
    if (!path) continue;
    if (auto id = findFile(*path)) return ModuleTarget{*id, true};
  }
  return std::nullopt;
}

}  // namespace skelton
