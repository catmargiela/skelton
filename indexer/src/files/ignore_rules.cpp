#include "files/ignore_rules.h"

#include "util/text_utils.h"

namespace skelton {

namespace {

// Folders that are never source code worth mapping.
constexpr std::string_view kDefaultIgnores[] = {
    ".git/",   ".skelton/", "node_modules/", "dist/",   "build/",  "out/",
    ".next/",  ".nuxt/",    ".turbo/",       ".vercel/", "coverage/", ".cache/",
    "__pycache__/", ".venv/", "venv/",       "*.min.js", "*.bundle.js",
    "vendor/", "target/", ".gradle/", "obj/",  // Go/PHP/Ruby dependencies, Rust/Java/C# builds
};

constexpr std::string_view kTestDirs[] = {"__tests__", "__mocks__", "test", "tests", "e2e"};

std::string_view baseName(std::string_view relPath) {
  const auto slash = relPath.rfind('/');
  return slash == std::string_view::npos ? relPath : relPath.substr(slash + 1);
}

bool isTestFile(std::string_view name) {
  return name.find(".test.") != std::string_view::npos ||
         name.find(".spec.") != std::string_view::npos;
}

std::string_view trim(std::string_view s) {
  while (!s.empty() && (s.front() == ' ' || s.front() == '\t')) s.remove_prefix(1);
  while (!s.empty() && (s.back() == ' ' || s.back() == '\t' || s.back() == '\r')) s.remove_suffix(1);
  return s;
}

}  // namespace

bool globMatch(std::string_view pattern, std::string_view text) {
  std::size_t p = 0, t = 0;
  std::size_t starP = std::string_view::npos, starT = 0;
  bool starCrossesSlash = false;
  while (t < text.size()) {
    if (p < pattern.size() && pattern[p] == '*') {
      starCrossesSlash = p + 1 < pattern.size() && pattern[p + 1] == '*';
      p += starCrossesSlash ? 2 : 1;
      if (starCrossesSlash && p < pattern.size() && pattern[p] == '/') ++p;  // "**/" also matches ""
      starP = p;
      starT = t;
      continue;
    }
    if (p < pattern.size() && (pattern[p] == '?' ? text[t] != '/' : pattern[p] == text[t])) {
      ++p;
      ++t;
      continue;
    }
    // Backtrack: let the last star swallow one more character.
    if (starP != std::string_view::npos && (starCrossesSlash || text[starT] != '/')) {
      p = starP;
      t = ++starT;
      continue;
    }
    return false;
  }
  while (p < pattern.size() && pattern[p] == '*') ++p;
  return p == pattern.size();
}

IgnoreRules IgnoreRules::load(const std::filesystem::path& root, bool excludeTests) {
  IgnoreRules rules;
  rules.excludeTests_ = excludeTests;
  for (std::string_view line : kDefaultIgnores) rules.addLines(line);
  for (const char* name : {".gitignore", ".skeltonignore"}) {
    if (auto text = readFile(root / name)) rules.addLines(*text);
  }
  return rules;
}

void IgnoreRules::addLines(std::string_view text) {
  if (startsWith(text, "\xEF\xBB\xBF")) text.remove_prefix(3);  // UTF-8 BOM (Notepad)
  std::size_t start = 0;
  while (start <= text.size()) {
    const auto end = text.find('\n', start);
    std::string_view line = trim(text.substr(start, end == std::string_view::npos ? text.npos : end - start));
    start = end == std::string_view::npos ? text.size() + 1 : end + 1;
    if (line.empty() || line.front() == '#' || line.front() == '!') continue;

    IgnorePattern pattern;
    if (line.back() == '/') {
      pattern.dirOnly = true;
      line.remove_suffix(1);
    }
    if (!line.empty() && line.front() == '/') {
      pattern.anchored = true;
      line.remove_prefix(1);
    }
    if (line.find('/') != std::string_view::npos) pattern.anchored = true;
    if (line.empty()) continue;
    pattern.glob = std::string(line);
    patterns_.push_back(std::move(pattern));
  }
}

bool IgnoreRules::isIgnored(std::string_view relPath, bool isDirectory) const {
  const std::string_view name = baseName(relPath);
  if (excludeTests_) {
    if (isDirectory) {
      for (std::string_view dir : kTestDirs) {
        if (name == dir) return true;
      }
    } else if (isTestFile(name)) {
      return true;
    }
  }
  for (const auto& pattern : patterns_) {
    if (pattern.dirOnly && !isDirectory) continue;
    // The walker prunes ignored folders, so matching the base name at each level
    // is enough for non-anchored patterns.
    if (globMatch(pattern.glob, pattern.anchored ? relPath : name)) return true;
  }
  return false;
}

}  // namespace skelton
