#include "file_walker.h"

#include <algorithm>
#include <system_error>

#include "text_utils.h"

namespace fs = std::filesystem;

namespace skelton {

std::string languageForPath(std::string_view relPath) {
  if (endsWith(relPath, ".d.ts") || endsWith(relPath, ".d.mts") || endsWith(relPath, ".d.cts")) {
    return "";  // declaration files only describe types of other code
  }
  if (endsWith(relPath, ".tsx")) return "tsx";
  for (std::string_view ext : {".ts", ".mts", ".cts"}) {
    if (endsWith(relPath, ext)) return "typescript";
  }
  for (std::string_view ext : {".js", ".jsx", ".mjs", ".cjs"}) {
    if (endsWith(relPath, ext)) return "javascript";
  }
  return "";
}

std::vector<SourceFile> walkProject(const fs::path& root, const IgnoreRules& rules) {
  std::vector<SourceFile> files;
  std::error_code ec;
  fs::recursive_directory_iterator it(root, fs::directory_options::skip_permission_denied, ec);
  const fs::recursive_directory_iterator end;
  for (; !ec && it != end; it.increment(ec)) {
    const fs::directory_entry& entry = *it;
    std::error_code entryEc;
    const bool isDir = entry.is_directory(entryEc);
    const std::string rel = toUtf8(fs::relative(entry.path(), root, entryEc));
    if (entryEc) continue;
    if (rules.isIgnored(rel, isDir)) {
      if (isDir) it.disable_recursion_pending();
      continue;
    }
    if (isDir || !entry.is_regular_file(entryEc)) continue;

    std::string language = languageForPath(rel);
    if (language.empty()) continue;
    SourceFile file;
    file.relPath = rel;
    file.absPath = entry.path();
    file.language = std::move(language);
    file.size = static_cast<std::int64_t>(entry.file_size(entryEc));
    file.mtime = static_cast<std::int64_t>(entry.last_write_time(entryEc).time_since_epoch().count());
    files.push_back(std::move(file));
  }
  // Stable order: same input, same database, on every OS.
  std::sort(files.begin(), files.end(),
            [](const SourceFile& a, const SourceFile& b) { return a.relPath < b.relPath; });
  return files;
}

}  // namespace skelton
