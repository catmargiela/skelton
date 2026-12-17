#include "files/file_walker.h"

#include <algorithm>
#include <system_error>

#include "resolve/module_config.h"
#include "util/text_utils.h"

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
  if (endsWith(relPath, ".py")) return "python";
  if (endsWith(relPath, ".go")) return "go";
  if (endsWith(relPath, ".rs")) return "rust";
  if (endsWith(relPath, ".java")) return "java";
  if (endsWith(relPath, ".cs")) return "csharp";
  if (endsWith(relPath, ".kt") || endsWith(relPath, ".kts")) return "kotlin";
  if (endsWith(relPath, ".php")) return "php";
  if (endsWith(relPath, ".rb")) return "ruby";
  return "";
}

std::vector<SourceFile> walkProject(const fs::path& root, const IgnoreRules& rules,
                                    std::vector<std::string>* configFiles) {
  std::vector<SourceFile> files;
  std::error_code ec;
  fs::recursive_directory_iterator it(root, fs::directory_options::skip_permission_denied, ec);
  const fs::recursive_directory_iterator end;
  for (; !ec && it != end; it.increment(ec)) {
    const fs::directory_entry& entry = *it;
    std::error_code entryEc;
    const bool isDir = entry.is_directory(entryEc);
    // Lexical, not fs::relative(): a symlink keeps its own path instead of its target's
    // (two entries would otherwise share one path), and no extra system call per file.
    const std::string rel = toUtf8(entry.path().lexically_relative(root));
    if (rel.empty() || startsWith(rel, "..")) continue;
    if (rules.isIgnored(rel, isDir)) {
      if (isDir) it.disable_recursion_pending();
      continue;
    }
    if (isDir || !entry.is_regular_file(entryEc)) continue;

    std::string language = languageForPath(rel);
    if (language.empty()) {
      if (configFiles && isModuleConfigFile(toUtf8(entry.path().filename()))) configFiles->push_back(rel);
      continue;
    }
    SourceFile file;
    file.relPath = rel;
    file.absPath = entry.path();
    file.language = std::move(language);
    file.size = static_cast<std::int64_t>(entry.file_size(entryEc));
    file.mtime = static_cast<std::int64_t>(entry.last_write_time(entryEc).time_since_epoch().count());
    files.push_back(std::move(file));
  }
  // A partial list would make the indexer delete every file it missed: fail instead.
  if (ec) throw WalkError("cannot read the project folder: " + ec.message());
  // Stable order: same input, same database, on every OS.
  std::sort(files.begin(), files.end(),
            [](const SourceFile& a, const SourceFile& b) { return a.relPath < b.relPath; });
  return files;
}

}  // namespace skelton
