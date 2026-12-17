// Reads and writes per-file data (files, nodes, raw references) in the database.
#pragma once

#include <cstdint>
#include <string>
#include <unordered_map>

#include "store/database.h"
#include "extract/extractor.h"
#include "files/file_walker.h"

namespace skelton {

struct StoredFile {
  std::int64_t id = 0;
  std::string hash;
  std::int64_t size = 0;
  std::int64_t mtime = 0;
};

// Indexed files by relative path.
std::unordered_map<std::string, StoredFile> loadStoredFiles(Database& db);

// Writes the files of one indexing run. Reuses its prepared statements; use inside a transaction.
class FileWriter {
 public:
  explicit FileWriter(Database& db);

  // Removes a file and, through ON DELETE CASCADE, its nodes, edges and raw references.
  void remove(std::int64_t fileId);
  // Content unchanged but the file was touched: remember the new modification time.
  void touch(std::int64_t fileId, std::int64_t mtime);
  void write(const SourceFile& file, const std::string& hash, const FileExtract& extract, std::int64_t now);

 private:
  Database& db_;
  Statement deleteFile_, touchFile_, insertFile_, insertNode_, insertEdge_, insertRef_, insertBinding_,
      insertImport_;
};

}  // namespace skelton
