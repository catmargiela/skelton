#include "util/text_utils.h"

#include <cctype>
#include <fstream>
#include <sstream>

namespace skelton {

std::string toUtf8(const std::filesystem::path& p) {
  const std::u8string u8 = p.generic_u8string();
  return std::string(u8.begin(), u8.end());
}

std::filesystem::path fromUtf8(std::string_view utf8) {
  return std::filesystem::path(std::u8string(utf8.begin(), utf8.end()));
}

std::string hashContent(std::string_view data) {
  std::uint64_t h = 1469598103934665603ULL;  // FNV offset basis
  for (unsigned char c : data) {
    h ^= c;
    h *= 1099511628211ULL;  // FNV prime
  }
  static const char* digits = "0123456789abcdef";
  std::string out(16, '0');
  for (int i = 15; i >= 0; --i) {
    out[static_cast<std::size_t>(i)] = digits[h & 0xF];
    h >>= 4;
  }
  return out;
}

std::optional<std::string> readFile(const std::filesystem::path& p) {
  std::ifstream in(p, std::ios::binary);
  if (!in) return std::nullopt;
  std::ostringstream buffer;
  buffer << in.rdbuf();
  if (in.bad()) return std::nullopt;
  return buffer.str();
}

std::string collapseWhitespace(std::string_view text) {
  std::string out;
  out.reserve(text.size());
  bool pendingSpace = false;
  for (char c : text) {
    if (std::isspace(static_cast<unsigned char>(c))) {
      pendingSpace = !out.empty();
      continue;
    }
    if (pendingSpace) out.push_back(' ');
    pendingSpace = false;
    out.push_back(c);
  }
  return out;
}

std::string truncateUtf8(std::string_view text, std::size_t maxBytes) {
  if (text.size() <= maxBytes) return std::string(text);
  std::size_t cut = maxBytes;
  // Step back while on a UTF-8 continuation byte (10xxxxxx).
  while (cut > 0 && (static_cast<unsigned char>(text[cut]) & 0xC0) == 0x80) --cut;
  return std::string(text.substr(0, cut)) + "\xE2\x80\xA6";  // "…"
}

int countLines(std::string_view text) {
  if (text.empty()) return 0;
  int lines = 1;
  for (char c : text) {
    if (c == '\n') ++lines;
  }
  if (text.back() == '\n') --lines;
  return lines;
}

bool startsWith(std::string_view s, std::string_view prefix) {
  return s.size() >= prefix.size() && s.substr(0, prefix.size()) == prefix;
}

bool endsWith(std::string_view s, std::string_view suffix) {
  return s.size() >= suffix.size() && s.substr(s.size() - suffix.size()) == suffix;
}

}  // namespace skelton

namespace skelton {

std::string stripComments(std::string_view text) {
  std::string out;
  out.reserve(text.size());
  for (std::size_t i = 0; i < text.size(); ++i) {
    if (text[i] == '/' && i + 1 < text.size() && text[i + 1] == '*') {
      const auto end = text.find("*/", i + 2);
      i = end == std::string_view::npos ? text.size() : end + 1;
      out.push_back(' ');
    } else if (text[i] == '/' && i + 1 < text.size() && text[i + 1] == '/' && (i == 0 || text[i - 1] != ':')) {
      const auto end = text.find('\n', i);  // keep "https://": a URL is not a comment
      i = end == std::string_view::npos ? text.size() : end;
      out.push_back(' ');
    } else {
      out.push_back(text[i]);
    }
  }
  return out;
}

std::string identifierTerms(std::string_view name) {
  std::string out;
  auto isUpper = [](char c) { return c >= 'A' && c <= 'Z'; };
  auto isLower = [](char c) { return c >= 'a' && c <= 'z'; };
  auto isDigit = [](char c) { return c >= '0' && c <= '9'; };
  for (std::size_t i = 0; i < name.size(); ++i) {
    const char c = name[i];
    if (!isUpper(c) && !isLower(c) && !isDigit(c)) {  // _ - $ . and non-ASCII separate words
      if (!out.empty() && out.back() != ' ') out.push_back(' ');
      continue;
    }
    const char prev = i > 0 ? name[i - 1] : '\0';
    const char next = i + 1 < name.size() ? name[i + 1] : '\0';
    // New word: aB, 1a after letters, or the last capital of an acronym followed by lowercase (HTTPServer).
    const bool boundary = (isUpper(c) && (isLower(prev) || isDigit(prev))) ||
                          (isUpper(c) && isUpper(prev) && isLower(next)) ||
                          (isDigit(c) && (isLower(prev) || isUpper(prev)));
    if (boundary && !out.empty() && out.back() != ' ') out.push_back(' ');
    out.push_back(isUpper(c) ? static_cast<char>(c - 'A' + 'a') : c);
  }
  while (!out.empty() && out.back() == ' ') out.pop_back();
  return out;
}

}  // namespace skelton
