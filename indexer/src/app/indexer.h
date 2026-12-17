// One indexing run: find changed files, parse them in parallel, store them, rebuild edges.
#pragma once

#include <cstdint>
#include <string>

#include "cli_args.h"

namespace skelton {

struct IndexSummary {
  std::int64_t filesScanned = 0;    // source files found on disk
  std::int64_t filesIndexed = 0;    // new or changed, parsed in this run
  std::int64_t filesUnchanged = 0;
  std::int64_t filesRemoved = 0;    // in the index but gone from disk
  std::int64_t filesSkipped = 0;    // unreadable or too large
  std::int64_t filesWithErrors = 0; // indexed files containing syntax errors
  std::int64_t nodes = 0;
  std::int64_t edges = 0;
  std::int64_t durationMs = 0;
  std::string dbPath;
};

IndexSummary runIndex(const Options& options);

std::string summaryToJson(const IndexSummary& summary);

}  // namespace skelton
