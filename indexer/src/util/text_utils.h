// Small string and file helpers shared by the whole indexer.
#pragma once

#include <cstdint>
#include <filesystem>
#include <optional>
#include <string>
#include <string_view>

namespace skelton {

// Path as UTF-8 with forward slashes, on every OS (Windows uses wide strings internally).
std::string toUtf8(const std::filesystem::path& p);

// Inverse of toUtf8: builds a path from a UTF-8 string.
std::filesystem::path fromUtf8(std::string_view utf8);

// Fast 64-bit content hash (FNV-1a) as 16 hex characters. Used only to detect changes.
std::string hashContent(std::string_view data);

// Whole file in memory, or nothing if it cannot be read.
std::optional<std::string> readFile(const std::filesystem::path& p);

// Replaces runs of whitespace (including newlines) by one space and trims both ends.
std::string collapseWhitespace(std::string_view text);

// Cuts text to at most maxBytes without splitting a UTF-8 character; adds "…" when cut.
std::string truncateUtf8(std::string_view text, std::size_t maxBytes);

// Number of lines (a final line without '\n' still counts).
int countLines(std::string_view text);

bool startsWith(std::string_view s, std::string_view prefix);
bool endsWith(std::string_view s, std::string_view suffix);

}  // namespace skelton

namespace skelton {

// Removes /* … */ and // … comments (signatures are shown on one line).
std::string stripComments(std::string_view text);

// Words of an identifier, lowercased, for search: "getUserById" -> "get user by id",
// "HTTPServer_v2" -> "http server v2".
std::string identifierTerms(std::string_view name);

}  // namespace skelton
