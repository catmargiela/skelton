// Turns the raw references of every file (calls, imports, inheritance) into graph edges.
#pragma once

#include <set>
#include <string>

#include "store/database.h"
#include "resolve/module_config.h"

namespace skelton {

// Every "extends" / "implements" link, by file path and qualified name (ids change on re-index).
using InheritanceSet = std::set<std::string>;

// Recomputes every edge except "contains", writing only the differences. Use inside a transaction.
void resolveEdges(Database& db, const ModuleConfig& config);

// Recomputes only the edges leaving the files listed in temp.affected_files. Returns false,
// writing nothing, when the project's inheritance differs from `before`: base classes are used
// by every file, so only a full pass is then correct.
bool resolveEdgesOf(Database& db, const InheritanceSet& before, const ModuleConfig& config);

// The inheritance links currently in the database.
InheritanceSet inheritanceInDatabase(Database& db);

}  // namespace skelton
