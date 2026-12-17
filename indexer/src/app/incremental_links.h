// Updates the links after a few files changed, without recomputing those of the whole project.
//
// A reference in file F can only change its target when F itself changed, when F had a link
// into a changed file (its symbols get new ids), when F imports a changed file (directly or
// through re-exports), or when its name is declared differently by the changed files (lookups
// by name across the project). Those files are re-resolved;
// every other link stays as it is. Cases this reasoning does not cover fall back to a full pass:
// files added or removed or a changed tsconfig/package.json (imports may point elsewhere), a
// changed inheritance, or so many
// affected files that a full pass costs about the same.
#pragma once

#include <cstdint>
#include <map>
#include <string>
#include <unordered_set>
#include <vector>

#include "store/database.h"
#include "resolve/resolver.h"

namespace skelton {

// What must be read before the changed files are rewritten (their nodes and links disappear).
struct LinkSnapshot {
  std::map<std::string, std::string> symbols;     // how the changed files declared each name
  std::unordered_set<std::int64_t> dependents;  // files linked into them or importing them
                                                // (through re-exports too)
  InheritanceSet inheritance;
};

LinkSnapshot snapshotLinks(Database& db, const std::vector<std::int64_t>& changedFileIds);

// After the changed files (given by path) were rewritten. Use inside the same transaction.
void updateLinks(Database& db, const LinkSnapshot& before, const std::vector<std::string>& changedPaths,
                 const ModuleConfig& config);

}  // namespace skelton
