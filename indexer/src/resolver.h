// Turns the raw references of every file (calls, imports, inheritance) into graph edges.
// Runs over the whole project after each indexing pass: a change in one file can
// create or break links from many others.
#pragma once

#include "database.h"

namespace skelton {

// Replaces every edge except "contains". Use inside a transaction.
void resolveEdges(Database& db);

}  // namespace skelton
