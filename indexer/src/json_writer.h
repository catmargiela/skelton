// Minimal JSON output for the indexer's summary (flat object of numbers and strings).
#pragma once

#include <cstdint>
#include <string>
#include <string_view>

namespace skelton {

class JsonObject {
 public:
  JsonObject& add(std::string_view key, std::int64_t value);
  JsonObject& add(std::string_view key, std::string_view value);
  JsonObject& addRaw(std::string_view key, std::string_view json);  // value already in JSON
  std::string str() const { return "{" + body_ + "}"; }

 private:
  void key(std::string_view k);
  std::string body_;
};

std::string jsonEscape(std::string_view text);

}  // namespace skelton
