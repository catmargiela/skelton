#include "resolve/resolver.h"

#include <algorithm>
#include <optional>
#include <unordered_set>

#include "resolve/module_resolver.h"
#include "resolve/resolver_data.h"
#include "util/text_utils.h"

namespace skelton {

using namespace detail;

namespace {

constexpr int kMaxDepth = 6;  // re-export chains and inheritance chains

// Method names so common in built-in objects (arrays, promises, console…) that a
// project-wide guess on the name alone would mostly be wrong.
const std::unordered_set<std::string> kCommonMethodNames = {
    "map", "filter", "reduce", "forEach", "push", "pop", "shift", "unshift", "slice", "splice", "join",
    "split", "concat", "includes", "indexOf", "find", "findIndex", "some", "every", "sort", "keys",
    "values", "entries", "get", "set", "has", "delete", "add", "clear", "then", "catch", "finally",
    "toString", "valueOf", "log", "error", "warn", "info", "debug", "apply", "call", "bind", "replace",
    "trim", "toFixed", "parse", "stringify", "send", "json", "on", "emit", "close", "open", "next",
    "write", "read", "start", "stop", "run", "update", "create", "remove", "init", "render", "default",
    // Python built-in types (list, dict, str, file…)
    "append", "extend", "insert", "items", "format", "strip", "lstrip", "rstrip", "lower", "upper",
    "startswith", "endswith", "encode", "decode", "copy", "count", "index", "setdefault", "exists",
    // Rust standard traits and types (Option, Result, Vec, String, iterators…)
    "new", "unwrap", "expect", "clone", "iter", "iter_mut", "into_iter", "collect", "into", "from", "as_ref",
    "as_mut", "as_str", "as_bytes", "to_string", "to_owned", "len", "is_empty", "is_some", "is_none", "ok",
    "err", "unwrap_or", "unwrap_or_else", "unwrap_or_default", "map_err", "and_then", "ok_or", "borrow",
    "borrow_mut", "lock", "fmt", "args", "arg", "take", "push_str", "contains", "with_capacity", "extend_from_slice",
    // Ruby core (Object, Hash, Array, String, IO)
    "each", "each_with_index", "to_s", "to_h", "to_hash", "to_a", "to_sym", "to_i", "key?", "include?", "empty?",
    "nil?", "is_a?", "respond_to?", "print", "puts", "merge", "fetch", "size", "length", "first", "last", "dup",
    "freeze", "select", "reject", "each_pair", "tap", "send", "public_send", "inspect", "raise"};

// Only JavaScript and TypeScript hide what a file does not export. Elsewhere an import names
// what the compiler already allowed (Rust's private items reach child modules, Python's _names
// can be imported): any top-level name is a valid target.
bool exportsAreExplicit(const std::string& path) {
  for (const char* ext : {".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"}) {
    const std::size_t n = std::char_traits<char>::length(ext);
    if (path.size() > n && path.compare(path.size() - n, n, ext) == 0) return true;
  }
  return false;
}

// Python: every name a module imports can be imported from it (`from pkg import X` re-exports).
bool importsAreExports(const std::string& path) { return path.size() > 3 && path.compare(path.size() - 3, 3, ".py") == 0; }

struct Resolved {
  std::int64_t id = 0;
  bool inferred = false;
};

// Result of looking a plain name up in a file's scope.
struct Lookup {
  std::optional<Resolved> symbol;
  bool external = false;  // imported from a package: never guess a project symbol for it
};

class Resolver {
 public:
  Resolver(GraphData& g, const ModuleConfig& config) : g_(g), modules_(buildPathIndex(g), config) {
    for (const auto& [fileId, path] : g_.filePaths) {
      if (sharesFolderScope(path)) folders_[std::string(folderOf(path))].push_back(fileId);
    }
    // By path, not by id: ids change when a file is analysed again, the order must not.
    for (auto& [folder, files] : folders_) {
      std::sort(files.begin(), files.end(),
                [this](std::int64_t a, std::int64_t b) { return g_.filePaths.at(a) < g_.filePaths.at(b); });
    }
    attachDetachedMethods();
  }

  EdgeMap run() {
    resolveImports();
    // Pass 1: inheritance and instantiation, needed to follow `this.x()` and `service.x()`.
    for (const auto& r : g_.refs) {
      if (r.kind == "extends" || r.kind == "implements" || r.kind == "new") resolveRef(r);
    }
    for (const auto& r : g_.refs) {
      if (r.kind == "call" || r.kind == "render") resolveRef(r);
    }
    return std::move(edges_);
  }

 private:
  GraphData& g_;
  ModuleResolver modules_;
  EdgeMap edges_;
  std::unordered_map<std::int64_t, Resolved> baseClass_;     // class id -> class it extends
  std::unordered_map<std::int64_t, Resolved> instanceOf_;    // variable id -> class it holds
  std::unordered_map<std::string, std::vector<std::int64_t>> folders_;  // folder-scoped files (Go)
  std::unordered_map<std::int64_t, std::int64_t> ownerClass_;  // detached method id -> its type

  // The files whose top-level names a file sees without importing them: itself first, then for
  // Go every other file of its folder, by path.
  std::vector<std::int64_t> scopeFiles(std::int64_t fileId) const {
    std::vector<std::int64_t> files{fileId};
    const std::string& path = g_.filePaths.at(fileId);
    if (!sharesFolderScope(path)) return files;
    if (const auto it = folders_.find(std::string(folderOf(path))); it != folders_.end()) {
      for (const std::int64_t other : it->second) {
        if (other != fileId) files.push_back(other);
      }
    }
    return files;
  }

  // "Server.Start" declared in a file of the package where `type Server` is.
  void attachDetachedMethods() {
    for (const std::int64_t id : g_.detachedMethods) {
      const NodeRow& method = g_.nodes.at(id);
      const auto dot = method.qualifiedName.rfind('.');
      if (dot == std::string::npos) continue;
      const std::string owner = method.qualifiedName.substr(0, dot);
      // Its package first (Go), then what its file imports (Rust: impl of a type used from elsewhere).
      const Lookup found = lookupInFile(method.fileId, owner);
      if (!found.symbol || found.symbol->inferred) continue;
      const std::string& kind = g_.nodes.at(found.symbol->id).kind;
      if (kind != "class" && kind != "interface" && kind != "enum") continue;
      g_.members[found.symbol->id].try_emplace(method.name, id);
      ownerClass_.emplace(id, found.symbol->id);
    }
  }

  static std::unordered_map<std::string, std::int64_t> buildPathIndex(const GraphData& g) {
    std::unordered_map<std::string, std::int64_t> index;
    for (const auto& [id, path] : g.filePaths) index.emplace(path, id);
    return index;
  }

  std::optional<ModuleTarget> module(std::int64_t fileId, const std::string& specifier) const {
    return modules_.resolve(g_.filePaths.at(fileId), specifier);
  }

  void resolveImports() {
    for (const auto& imp : g_.imports) {
      if (usesNamespaces(g_.filePaths.at(imp.fileId))) {  // "a.b.C": type C of namespace a.b
        const auto dot = imp.specifier.rfind('.');
        if (dot == std::string::npos) continue;
        const auto found = inNamespace(imp.specifier.substr(0, dot), imp.specifier.substr(dot + 1));
        if (!found) continue;
        const std::int64_t target = g_.nodes.at(found->id).fileId;
        if (target != imp.fileId) addEdge(edges_, g_.fileNodes[imp.fileId], g_.fileNodes[target], "imports", false, imp.line);
        continue;
      }
      const auto target = module(imp.fileId, imp.specifier);
      if (!target || target->fileId == imp.fileId) continue;
      addEdge(edges_, g_.fileNodes[imp.fileId], g_.fileNodes[target->fileId], "imports", target->inferred, imp.line);
    }
  }

  // Symbol exported by a file under `name` ("default" for the default export), following re-exports.
  std::optional<Resolved> exportedSymbol(std::int64_t fileId, const std::string& name, int depth) const {
    if (depth > kMaxDepth) return std::nullopt;
    for (const std::int64_t scopeFile : scopeFiles(fileId)) {
      if (auto found = exportedHere(scopeFile, name)) return found;
    }
    const auto bindings = g_.bindings.find(fileId);
    if (bindings == g_.bindings.end()) return std::nullopt;
    const bool allImports = importsAreExports(g_.filePaths.at(fileId));
    for (const auto& b : bindings->second) {  // export { name } from "./x"  /  export * from "./x"
      if (!(b.reExport || allImports) || (b.localName != name && b.localName != "*")) continue;
      const auto target = module(fileId, b.specifier);
      if (!target) continue;
      if (b.importedName == "*" && b.localName == name) {  // a module imported under that name
        return Resolved{g_.fileNodes.at(target->fileId), target->inferred};
      }
      const std::string& forwarded = b.localName == "*" ? name : b.importedName;
      if (auto found = exportedSymbol(target->fileId, forwarded, depth + 1)) {
        return Resolved{found->id, found->inferred || target->inferred};
      }
    }
    return std::nullopt;
  }

  // A symbol of this very file exported under `name`.
  std::optional<Resolved> exportedHere(std::int64_t fileId, const std::string& name) const {
    if (auto scope = g_.topLevel.find(fileId); scope != g_.topLevel.end()) {
      if (name == "default") {
        std::int64_t first = 0;  // lowest id: deterministic even with several candidates
        for (const auto& [symbolName, id] : scope->second) {
          if (g_.nodes.at(id).exported == 2 && (first == 0 || id < first)) first = id;
        }
        if (first != 0) return Resolved{first, false};
      } else if (auto it = scope->second.find(name); it != scope->second.end()) {
        const bool visible = g_.nodes.at(it->second).exported != 0 || !exportsAreExplicit(g_.filePaths.at(fileId));
        if (visible) return Resolved{it->second, false};
      }
    }
    return std::nullopt;
  }

  std::optional<Resolved> inNamespace(const std::string& ns, const std::string& name) const {
    const auto scope = g_.namespaces.find(ns);
    if (scope == g_.namespaces.end()) return std::nullopt;
    const auto it = scope->second.find(name);
    if (it == scope->second.end()) return std::nullopt;
    return Resolved{it->second, false};
  }

  // Java, Kotlin, C#: the file, its namespace and the enclosing ones, its imports by name, then
  // its wildcard imports (`import a.*`, `using A;`).
  Lookup lookupNamespaced(std::int64_t fileId, const std::string& name) const {
    if (auto scope = g_.topLevel.find(fileId); scope != g_.topLevel.end()) {
      if (auto it = scope->second.find(name); it != scope->second.end()) return {Resolved{it->second, false}, false};
    }
    const auto bindings = g_.bindings.find(fileId);
    if (bindings != g_.bindings.end()) {
      for (const auto& b : bindings->second) {
        if (b.localName != name) continue;
        if (auto found = inNamespace(b.specifier, b.importedName)) return {found, false};
        return {std::nullopt, !g_.namespaces.count(b.specifier)};  // a library type
      }
    }
    std::vector<std::string> own{""};
    if (auto it = g_.fileNamespaces.find(fileId); it != g_.fileNamespaces.end()) own = it->second;
    for (std::string ns : own) {
      for (;;) {
        if (auto found = inNamespace(ns, name)) return {found, false};
        const auto dot = ns.rfind('.');
        if (ns.empty()) break;
        ns = dot == std::string::npos ? "" : ns.substr(0, dot);
      }
    }
    bool external = false;
    if (bindings != g_.bindings.end()) {
      for (const auto& b : bindings->second) {
        if (b.localName != "*") continue;
        if (auto found = inNamespace(b.specifier, name)) return {found, false};
        external = external || !g_.namespaces.count(b.specifier);
      }
    }
    return {std::nullopt, external};
  }

  Lookup lookupInFile(std::int64_t fileId, const std::string& name) const {
    if (usesNamespaces(g_.filePaths.at(fileId))) return lookupNamespaced(fileId, name);
    if (auto bindings = g_.bindings.find(fileId); bindings != g_.bindings.end()) {
      for (const auto& b : bindings->second) {
        if (b.reExport || b.localName != name) continue;
        const auto target = module(fileId, b.specifier);
        if (!target) return {std::nullopt, true};
        if (b.importedName == "*") return {Resolved{g_.fileNodes.at(target->fileId), target->inferred}, false};
        auto found = exportedSymbol(target->fileId, b.importedName, 0);
        if (found) {
          found->inferred = found->inferred || target->inferred;
        } else if (auto sub = modules_.submodule(g_.filePaths.at(fileId), b.specifier, b.importedName)) {
          found = Resolved{g_.fileNodes.at(sub->fileId), sub->inferred};  // from pkg import module
        }
        return {found, false};
      }
    }
    for (const std::int64_t scopeFile : scopeFiles(fileId)) {  // this file, or its whole Go package
      if (auto scope = g_.topLevel.find(scopeFile); scope != g_.topLevel.end()) {
        if (auto it = scope->second.find(name); it != scope->second.end()) {
          return {Resolved{it->second, false}, false};
        }
      }
    }
    return fromWildcardImport(fileId, name);
  }

  // Python `from m import *`: the name may come from any of them (TypeScript has no such import).
  Lookup fromWildcardImport(std::int64_t fileId, const std::string& name) const {
    const auto bindings = g_.bindings.find(fileId);
    if (bindings == g_.bindings.end()) return {};
    bool external = false;
    for (const auto& b : bindings->second) {
      if (b.reExport || b.localName != "*") continue;
      const auto target = module(fileId, b.specifier);
      if (!target) {
        external = true;
        continue;
      }
      if (auto found = exportedSymbol(target->fileId, name, 0)) {
        found->inferred = found->inferred || target->inferred;
        return {found, false};
      }
    }
    return {std::nullopt, external};
  }

  // Only candidate when exactly one symbol of an accepted kind has this name in the whole project.
  std::optional<Resolved> uniqueByName(const std::string& name, std::initializer_list<std::string_view> kinds) const {
    const auto it = g_.byName.find(name);
    if (it == g_.byName.end()) return std::nullopt;
    std::optional<Resolved> found;
    for (const std::int64_t id : it->second) {
      const std::string& kind = g_.nodes.at(id).kind;
      bool accepted = false;
      for (const auto k : kinds) accepted = accepted || kind == k;
      if (!accepted) continue;
      if (found) return std::nullopt;  // ambiguous: better no edge than a wrong one
      found = Resolved{id, true};
    }
    return found;
  }

  // Method `name` of a class, looking up the classes it extends.
  std::optional<Resolved> memberOf(std::int64_t classId, const std::string& name, bool inferred, int depth) const {
    if (depth > kMaxDepth) return std::nullopt;
    if (auto scope = g_.members.find(classId); scope != g_.members.end()) {
      if (auto it = scope->second.find(name); it != scope->second.end()) return Resolved{it->second, inferred};
    }
    if (auto base = baseClass_.find(classId); base != baseClass_.end()) {
      return memberOf(base->second.id, name, inferred || base->second.inferred, depth + 1);
    }
    return std::nullopt;
  }

  std::int64_t enclosingClass(std::int64_t nodeId) const {
    for (int depth = 0; nodeId != 0 && depth < 32; ++depth) {
      const NodeRow& n = g_.nodes.at(nodeId);
      if (n.kind == "class" || (n.kind == "interface" && depth > 0)) return nodeId;
      if (auto owner = ownerClass_.find(nodeId); owner != ownerClass_.end()) return owner->second;
      nodeId = n.parentId;
    }
    return 0;
  }

  // Java, Kotlin, C#: a type declared inside an enclosing class is visible by its simple name.
  std::optional<Resolved> nestedType(const RefRow& r, const std::string& name) const {
    if (!usesNamespaces(g_.filePaths.at(r.fileId))) return std::nullopt;
    for (std::int64_t cls = enclosingClass(r.sourceId); cls != 0; cls = enclosingClass(g_.nodes.at(cls).parentId)) {
      if (auto found = memberOf(cls, name, false, 0); found && g_.nodes.at(found->id).kind != "method") return found;
    }
    return std::nullopt;
  }

  std::optional<Resolved> resolvePlain(const RefRow& r) const {
    if (auto nested = nestedType(r, r.name)) return nested;
    const std::string& path = g_.filePaths.at(r.fileId);
    const bool implicitSelf = (usesNamespaces(path) && !endsWith(path, ".php")) || endsWith(path, ".rb");
    if (r.kind == "call" && implicitSelf) {  // Kotlin, Ruby: save() inside a class is this.save()
      if (const std::int64_t cls = enclosingClass(r.sourceId)) {
        if (auto member = memberOf(cls, r.name, false, 0)) return member;
      }
    }
    const Lookup local = lookupInFile(r.fileId, r.name);
    if (local.symbol || local.external) return local.symbol;
    // Java, Kotlin, C#: a type found neither in the package nor in the imports is a library one
    // (String, List…); only calls on unknown objects are worth a guess.
    if (usesNamespaces(g_.filePaths.at(r.fileId)) && r.kind != "call") return std::nullopt;
    // Go sees only its package and its imports: a plain name found in neither is a built-in
    // (len, append, panic…), never a symbol of another package.
    if (sharesFolderScope(g_.filePaths.at(r.fileId))) return std::nullopt;
    if (r.kind == "new") return uniqueByName(r.name, {"class"});
    if (r.kind == "extends") return uniqueByName(r.name, {"class", "interface"});
    if (r.kind == "implements") return uniqueByName(r.name, {"interface", "class"});
    if (r.kind == "render") return uniqueByName(r.name, {"function", "class"});
    return uniqueByName(r.name, {"function", "class"});
  }

  std::optional<Resolved> resolveMember(const RefRow& r) const {
    if (r.objectName == "this") {
      const std::int64_t cls = enclosingClass(r.sourceId);
      return cls ? memberOf(cls, r.name, false, 0) : std::nullopt;
    }
    if (r.objectName != "?") {
      const auto nested = nestedType(r, r.objectName);
      Lookup object = nested ? Lookup{nested, false} : lookupInFile(r.fileId, r.objectName);
      // Ruby constants are global (Rails loads them without require): a class unique by name.
      if (!object.symbol && !object.external && endsWith(g_.filePaths.at(r.fileId), ".rb")) {
        object.symbol = uniqueByName(r.objectName, {"class", "namespace"});
      }
      if (object.external) return std::nullopt;  // lodash.map(), path.join()…
      if (object.symbol) {
        const NodeRow& target = g_.nodes.at(object.symbol->id);
        if (target.kind == "file") {  // import * as lib: lib.add() is add() exported by that file
          auto found = exportedSymbol(target.fileId, r.name, 0);
          if (found) found->inferred = found->inferred || object.symbol->inferred;
          return found;
        }
        if (target.kind == "class") return memberOf(object.symbol->id, r.name, object.symbol->inferred, 0);
        if (auto inst = instanceOf_.find(object.symbol->id); inst != instanceOf_.end()) {
          return memberOf(inst->second.id, r.name, true, 0);  // const s = new Service(); s.run()
        }
      }
    }
    if (r.kind == "new") return uniqueByName(r.name, {"class"});  // new lib.Service(), lib.Service()
    if (r.kind == "extends") return uniqueByName(r.name, {"class", "interface"});
    if (r.kind == "implements") return uniqueByName(r.name, {"interface", "class"});
    if (kCommonMethodNames.count(r.name)) return std::nullopt;
    return uniqueByName(r.name, {"method"});
  }

  void resolveRef(const RefRow& r) {
    const auto target = r.objectName.empty() ? resolvePlain(r) : resolveMember(r);
    if (!target) return;
    const bool callsClass = r.kind == "call" && g_.nodes.at(target->id).kind == "class";  // Python: Service()
    const std::string kind = callsClass           ? "instantiates"
                             : r.kind == "call"     ? "calls"
                             : r.kind == "new"    ? "instantiates"
                             : r.kind == "render" ? "renders"
                                                  : r.kind;  // extends, implements
    addEdge(edges_, r.sourceId, target->id, kind, target->inferred, r.line);
    const std::string& sourceKind = g_.nodes.at(r.sourceId).kind;
    if (r.kind == "extends" && sourceKind == "class") baseClass_.try_emplace(r.sourceId, *target);
    if (r.kind == "new" && sourceKind == "variable") instanceOf_.try_emplace(r.sourceId, *target);
  }
};

}  // namespace

namespace {

constexpr const char* kAllEdges =
    "SELECT id, source_id, target_id, kind, confidence, COALESCE(line, 0) FROM edges WHERE kind <> 'contains'";
constexpr const char* kAffectedEdges =
    "SELECT e.id, e.source_id, e.target_id, e.kind, e.confidence, COALESCE(e.line, 0) FROM edges e"
    " JOIN nodes n ON n.id = e.source_id"
    " WHERE n.file_id IN (SELECT id FROM temp.affected_files) AND e.kind <> 'contains'";

// Writes only the differences between the links `currentSql` selects and `wanted`: after a small
// change almost every link stays the same, and rewriting them all was most of the time spent.
void writeEdgeChanges(Database& db, const char* currentSql, EdgeMap wanted) {
  struct Existing {
    std::int64_t id;
    EdgeKey key;
    EdgeValue value;
  };
  std::vector<Existing> existing;  // read everything first: never write to a table while reading it
  {
    Statement q = db.prepare(currentSql);
    while (q.step()) {
      existing.push_back({q.columnInt(0), EdgeKey{q.columnInt(1), q.columnInt(2), q.columnText(3)},
                          EdgeValue{q.columnText(4) == "INFERRED", static_cast<int>(q.columnInt(5))}});
    }
  }
  Statement remove = db.prepare("DELETE FROM edges WHERE id = ?");
  Statement update = db.prepare("UPDATE edges SET confidence = ?, line = ? WHERE id = ?");
  for (const auto& e : existing) {
    const auto it = wanted.find(e.key);
    if (it == wanted.end()) {
      remove.bind(1, e.id).run();
      continue;
    }
    if (it->second.inferred != e.value.inferred || it->second.line != e.value.line) {
      update.bind(1, it->second.inferred ? "INFERRED" : "EXTRACTED")
          .bind(2, static_cast<std::int64_t>(it->second.line))
          .bind(3, e.id)
          .run();
    }
    wanted.erase(it);  // already in the database
  }
  Statement insert = db.prepare(
      "INSERT OR IGNORE INTO edges(source_id, target_id, kind, confidence, line) VALUES (?, ?, ?, ?, ?)");
  for (const auto& [key, value] : wanted) {
    const auto& [source, target, kind] = key;
    insert.bind(1, source).bind(2, target).bind(3, kind).bind(4, value.inferred ? "INFERRED" : "EXTRACTED")
        .bind(5, static_cast<std::int64_t>(value.line)).run();
  }
}

InheritanceSet inheritanceOf(Database& db, const EdgeMap& edges) {
  Statement where = db.prepare(
      "SELECT f.path, n.qualified_name FROM nodes n JOIN files f ON f.id = n.file_id WHERE n.id = ?");
  auto describe = [&where](std::int64_t id) {
    where.bind(1, id);
    std::string text = where.step() ? where.columnText(0) + "\t" + where.columnText(1) : "?";
    where.reset();
    return text;
  };
  InheritanceSet result;
  for (const auto& [key, value] : edges) {
    const auto& [source, target, kind] = key;
    if (kind == "extends" || kind == "implements") {
      result.insert(kind + "\t" + describe(source) + "\t" + describe(target));
    }
  }
  return result;
}

}  // namespace

void resolveEdges(Database& db, const ModuleConfig& config) {
  GraphData data = loadGraphData(db);
  writeEdgeChanges(db, kAllEdges, Resolver(data, config).run());
}

bool resolveEdgesOf(Database& db, const InheritanceSet& before, const ModuleConfig& config) {
  GraphData data = loadGraphData(db, true);
  EdgeMap edges = Resolver(data, config).run();
  if (inheritanceOf(db, edges) != before) return false;
  std::unordered_set<std::int64_t> affected;
  {
    Statement q = db.prepare("SELECT id FROM temp.affected_files");
    while (q.step()) affected.insert(q.columnInt(0));
  }
  for (auto it = edges.begin(); it != edges.end();) {  // inheritance of other files: unchanged
    if (affected.count(data.nodes.at(std::get<0>(it->first)).fileId)) ++it;
    else it = edges.erase(it);
  }
  writeEdgeChanges(db, kAffectedEdges, std::move(edges));
  return true;
}

InheritanceSet inheritanceInDatabase(Database& db) {
  Statement q = db.prepare(
      "SELECT e.kind, sf.path, sn.qualified_name, tf.path, tn.qualified_name FROM edges e"
      " JOIN nodes sn ON sn.id = e.source_id JOIN files sf ON sf.id = sn.file_id"
      " JOIN nodes tn ON tn.id = e.target_id JOIN files tf ON tf.id = tn.file_id"
      " WHERE e.kind IN ('extends', 'implements')");
  InheritanceSet result;
  while (q.step()) {
    result.insert(q.columnText(0) + "\t" + q.columnText(1) + "\t" + q.columnText(2) + "\t" + q.columnText(3) +
                  "\t" + q.columnText(4));
  }
  return result;
}

}  // namespace skelton
