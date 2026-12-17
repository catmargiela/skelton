#include "resolve/module_config.h"

#include <algorithm>

#include "util/json_reader.h"
#include "resolve/module_resolver.h"
#include "util/text_utils.h"

namespace fs = std::filesystem;

namespace skelton {

namespace {

constexpr int kMaxExtends = 8;
// Part of the fingerprint: raise it when the way imports are resolved changes, so existing
// indexes redo their links once with the new rules.
constexpr int kResolutionVersion = 6;

std::string parentDir(std::string_view path) {
  const auto slash = path.rfind('/');
  return slash == std::string_view::npos ? std::string() : std::string(path.substr(0, slash));
}

std::string fileName(std::string_view path) {
  const auto slash = path.rfind('/');
  return std::string(slash == std::string_view::npos ? path : path.substr(slash + 1));
}

// `dir` + relative `path`, normalised; "" when it leaves the project.
std::string join(const std::string& dir, std::string_view path) {
  if (startsWith(path, "/")) return "";  // absolute: outside the project
  const auto joined = normalizePath(dir.empty() ? std::string(path) : dir + "/" + std::string(path));
  return joined ? *joined : "";
}

struct Reader {
  const fs::path& root;
  std::string fingerprintInput;

  // Parsed content of a project file (and remembered for the fingerprint).
  std::optional<JsonValue> read(const std::string& relPath) {
    const auto text = readFile(root / fromUtf8(relPath));
    if (!text) return std::nullopt;
    fingerprintInput += relPath + "\n" + *text + "\n";
    return parseJson(*text);
  }
};

// Where "extends" points: a relative file, or a package in node_modules.
std::string extendsTarget(const std::string& dir, const std::string& spec) {
  if (startsWith(spec, "./") || startsWith(spec, "../")) {
    std::string path = join(dir, spec);
    if (!path.empty() && !endsWith(path, ".json")) path += ".json";
    return path;
  }
  const std::string base = "node_modules/" + spec;
  return endsWith(spec, ".json") ? base : base + "/tsconfig.json";
}

// compilerOptions.baseUrl / paths of `relPath`, following "extends" (the child wins).
void loadCompilerOptions(Reader& reader, const std::string& relPath, ConfigScope& scope, int depth) {
  if (depth > kMaxExtends) return;
  const auto json = reader.read(relPath);
  if (!json || !json->isObject()) return;
  const std::string dir = parentDir(relPath);
  if (const JsonValue* ext = json->get("extends")) {  // parents first: this file overrides them
    if (ext->isString()) loadCompilerOptions(reader, extendsTarget(dir, ext->text), scope, depth + 1);
    for (const auto& item : ext->items) {
      if (item.isString()) loadCompilerOptions(reader, extendsTarget(dir, item.text), scope, depth + 1);
    }
  }
  const JsonValue* options = json->get("compilerOptions");
  if (!options || !options->isObject()) return;
  if (const JsonValue* baseUrl = options->get("baseUrl"); baseUrl && baseUrl->isString()) {
    scope.hasBaseUrl = true;
    scope.baseUrl = join(dir, baseUrl->text);
  }
  const JsonValue* paths = options->get("paths");
  if (!paths || !paths->isObject()) return;
  // Targets are relative to baseUrl when there is one, else to the file that declares them.
  const std::string from = scope.hasBaseUrl ? scope.baseUrl : dir;
  scope.paths.clear();
  for (const auto& [key, targets] : paths->fields) {
    PathAlias alias;
    const auto star = key.find('*');
    alias.wildcard = star != std::string::npos;
    alias.prefix = alias.wildcard ? key.substr(0, star) : key;
    alias.suffix = alias.wildcard ? key.substr(star + 1) : "";
    for (const auto& t : targets.items) {
      if (t.isString()) alias.targets.push_back(join(from, t.text));
    }
    scope.paths.push_back(std::move(alias));
  }
}

// "types": "./dist/index.d.ts" -> "dist/index"; the resolver tries extensions and src/.
void addEntry(LocalPackage& pkg, const JsonValue* value) {
  if (!value) return;
  if (value->isString()) {
    std::string path = join(pkg.dir, value->text);
    for (std::string_view ext : {".d.ts", ".d.mts", ".d.cts", ".js", ".mjs", ".cjs", ".ts", ".tsx"}) {
      if (endsWith(path, ext)) {
        path.resize(path.size() - ext.size());
        break;
      }
    }
    if (!path.empty() && std::find(pkg.entries.begin(), pkg.entries.end(), path) == pkg.entries.end()) {
      pkg.entries.push_back(path);
    }
    return;
  }
  // Conditions ({ "types", "import", "my-source", … }): any of them may name the source file,
  // and only files of the project can match, so every one is a candidate, in file order.
  if (value->isObject()) {
    for (const auto& [condition, target] : value->fields) addEntry(pkg, &target);
  }
  for (const auto& item : value->items) addEntry(pkg, &item);  // fallback arrays
}

// Every string under a condition object, project-relative ("./src/*.js" keeps its star).
void collectTargets(const std::string& dir, const JsonValue& value, std::vector<std::string>& out) {
  if (value.isString()) {
    const std::string path = join(dir, value.text);
    if (!path.empty()) out.push_back(path);
  }
  for (const auto& [condition, target] : value.fields) collectTargets(dir, target, out);
  for (const auto& item : value.items) collectTargets(dir, item, out);
}

void addExports(LocalPackage& pkg, const JsonValue* exports) {
  if (!exports) return;
  const bool subpathMap = exports->isObject() && !exports->fields.empty() && startsWith(exports->fields.front().first, ".");
  if (!subpathMap) return addEntry(pkg, exports);  // "exports": "./x.js" or conditions only
  for (const auto& [key, target] : exports->fields) {
    if (key == ".") {
      addEntry(pkg, &target);
    } else if (startsWith(key, "./")) {
      std::vector<std::string> targets;
      collectTargets(pkg.dir, target, targets);
      pkg.subpaths.emplace_back(key.substr(2), std::move(targets));
    }
  }
}

// "module github.com/acme/app" in go.mod.
void loadGoModule(Reader& reader, const std::string& relPath, ModuleConfig& config) {
  const auto text = readFile(reader.root / fromUtf8(relPath));
  if (!text) return;
  reader.fingerprintInput += relPath + "\n" + *text + "\n";
  std::size_t start = 0;
  while (start < text->size()) {
    const auto end = text->find('\n', start);
    std::string_view line = std::string_view(*text).substr(start, end == std::string::npos ? std::string::npos : end - start);
    start = end == std::string::npos ? text->size() : end + 1;
    if (!startsWith(line, "module")) continue;
    line.remove_prefix(6);
    std::string path = collapseWhitespace(line);
    if (const auto comment = path.find("//"); comment != std::string::npos) path = collapseWhitespace(path.substr(0, comment));
    if (path.size() >= 2 && path.front() == '"') path = path.substr(1, path.size() - 2);
    if (!path.empty()) config.goModules.push_back({parentDir(relPath), path});
    return;
  }
}

// name = "my-crate" under [package] in Cargo.toml.
void loadRustCrate(Reader& reader, const std::string& relPath, ModuleConfig& config) {
  const auto text = readFile(reader.root / fromUtf8(relPath));
  if (!text) return;
  reader.fingerprintInput += relPath + "\n" + *text + "\n";
  bool inPackage = false;
  std::size_t start = 0;
  while (start < text->size()) {
    const auto end = text->find('\n', start);
    const std::string line =
        collapseWhitespace(std::string_view(*text).substr(start, end == std::string::npos ? std::string::npos : end - start));
    start = end == std::string::npos ? text->size() : end + 1;
    if (startsWith(line, "[")) inPackage = line == "[package]";
    if (!inPackage || !startsWith(line, "name")) continue;
    const auto open = line.find('"'), close = line.rfind('"');
    if (open == std::string::npos || close <= open) continue;
    std::string name = line.substr(open + 1, close - open - 1);
    std::replace(name.begin(), name.end(), '-', '_');
    config.rustCrates.push_back({parentDir(relPath), name});
    return;
  }
  config.rustCrates.push_back({parentDir(relPath), ""});  // a workspace root: still a crate folder
}

void loadPackage(Reader& reader, const std::string& relPath, ModuleConfig& config) {
  const auto json = reader.read(relPath);
  if (!json || !json->isObject()) return;
  const JsonValue* name = json->get("name");
  if (!name || !name->isString() || name->text.empty()) return;
  LocalPackage pkg;
  pkg.dir = parentDir(relPath);
  addEntry(pkg, json->get("source"));
  addExports(pkg, json->get("exports"));
  for (const char* field : {"types", "typings", "module", "main"}) addEntry(pkg, json->get(field));
  config.packages.try_emplace(name->text, std::move(pkg));  // the first (shallowest) wins
}

}  // namespace

bool isModuleConfigFile(std::string_view name) {
  return name == "package.json" || name == "jsconfig.json" || name == "tsconfig.json" || name == "go.mod" ||
         name == "Cargo.toml";
}

ModuleConfig loadModuleConfig(const fs::path& root, const std::vector<std::string>& configFiles) {
  ModuleConfig config;
  Reader reader{root, {}};
  std::vector<std::string> sorted = configFiles;
  std::sort(sorted.begin(), sorted.end());  // same input, same result, on every OS
  std::unordered_map<std::string, bool> hasTsconfig;  // a folder's tsconfig wins over its jsconfig
  for (const auto& path : sorted) {
    if (fileName(path) == "tsconfig.json") hasTsconfig[parentDir(path)] = true;
  }
  for (const auto& path : sorted) {
    const std::string name = fileName(path);
    if (name == "go.mod") {
      loadGoModule(reader, path, config);
    } else if (name == "Cargo.toml") {
      loadRustCrate(reader, path, config);
    } else if (name == "package.json") {
      loadPackage(reader, path, config);
    } else if (name == "tsconfig.json" || !hasTsconfig.count(parentDir(path))) {
      ConfigScope scope;
      scope.dir = parentDir(path);
      loadCompilerOptions(reader, path, scope, 0);
      config.scopes.push_back(std::move(scope));
    }
  }
  std::stable_sort(config.scopes.begin(), config.scopes.end(),
                   [](const ConfigScope& a, const ConfigScope& b) { return a.dir.size() > b.dir.size(); });
  std::stable_sort(config.rustCrates.begin(), config.rustCrates.end(),
                   [](const RustCrate& a, const RustCrate& b) { return a.dir.size() > b.dir.size(); });
  std::stable_sort(config.goModules.begin(), config.goModules.end(),
                   [](const GoModule& a, const GoModule& b) { return a.path.size() > b.path.size(); });
  config.fingerprint = hashContent("v" + std::to_string(kResolutionVersion) + "\n" + reader.fingerprintInput);
  return config;
}

}  // namespace skelton
