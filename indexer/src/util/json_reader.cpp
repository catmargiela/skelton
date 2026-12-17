#include "util/json_reader.h"

#include <cstdlib>

namespace skelton {

const JsonValue* JsonValue::get(std::string_view key) const {
  const JsonValue* found = nullptr;
  for (const auto& [name, value] : fields) {
    if (name == key) found = &value;
  }
  return found;
}

namespace {

constexpr int kMaxDepth = 64;

class Parser {
 public:
  explicit Parser(std::string_view text) : s_(text) {}

  std::optional<JsonValue> document() {
    skipBlank();
    auto value = parseValue(0);
    skipBlank();
    if (!value || pos_ != s_.size()) return std::nullopt;
    return value;
  }

 private:
  std::string_view s_;
  std::size_t pos_ = 0;

  bool more() const { return pos_ < s_.size(); }
  char peek() const { return more() ? s_[pos_] : '\0'; }

  void skipBlank() {
    while (more()) {
      const char c = s_[pos_];
      if (c == ' ' || c == '\t' || c == '\n' || c == '\r') {
        ++pos_;
      } else if (s_.substr(pos_, 2) == "//") {
        while (more() && s_[pos_] != '\n') ++pos_;
      } else if (s_.substr(pos_, 2) == "/*") {
        const auto end = s_.find("*/", pos_ + 2);
        pos_ = end == std::string_view::npos ? s_.size() : end + 2;
      } else if (pos_ == 0 && s_.substr(0, 3) == "\xEF\xBB\xBF") {
        pos_ = 3;  // UTF-8 byte order mark
      } else {
        return;
      }
    }
  }

  std::optional<JsonValue> parseValue(int depth) {
    if (depth > kMaxDepth) return std::nullopt;
    const char c = peek();
    if (c == '{') return parseObject(depth);
    if (c == '[') return parseArray(depth);
    if (c == '"') {
      auto text = parseString();
      if (!text) return std::nullopt;
      JsonValue v;
      v.type = JsonValue::Type::String;
      v.text = std::move(*text);
      return v;
    }
    for (const auto& [word, type, flag] : {std::tuple{"true", JsonValue::Type::Bool, true},
                                           std::tuple{"false", JsonValue::Type::Bool, false},
                                           std::tuple{"null", JsonValue::Type::Null, false}}) {
      const std::string_view w(word);
      if (s_.substr(pos_, w.size()) == w) {
        pos_ += w.size();
        JsonValue v;
        v.type = type;
        v.boolean = flag;
        return v;
      }
    }
    return parseNumber();
  }

  std::optional<JsonValue> parseNumber() {
    const std::size_t start = pos_;
    while (more() && std::string_view("+-0123456789.eE").find(s_[pos_]) != std::string_view::npos) ++pos_;
    if (start == pos_) return std::nullopt;
    JsonValue v;
    v.type = JsonValue::Type::Number;
    v.number = std::strtod(std::string(s_.substr(start, pos_ - start)).c_str(), nullptr);
    return v;
  }

  static void appendUtf8(std::string& out, unsigned code) {
    if (code < 0x80) {
      out.push_back(static_cast<char>(code));
    } else if (code < 0x800) {
      out.push_back(static_cast<char>(0xC0 | (code >> 6)));
      out.push_back(static_cast<char>(0x80 | (code & 0x3F)));
    } else {
      out.push_back(static_cast<char>(0xE0 | (code >> 12)));
      out.push_back(static_cast<char>(0x80 | ((code >> 6) & 0x3F)));
      out.push_back(static_cast<char>(0x80 | (code & 0x3F)));
    }
  }

  std::optional<std::string> parseString() {
    ++pos_;  // opening quote
    std::string out;
    while (more()) {
      const char c = s_[pos_++];
      if (c == '"') return out;
      if (c != '\\') {
        out.push_back(c);
        continue;
      }
      if (!more()) return std::nullopt;
      const char e = s_[pos_++];
      switch (e) {
        case 'n': out.push_back('\n'); break;
        case 't': out.push_back('\t'); break;
        case 'r': out.push_back('\r'); break;
        case 'b': out.push_back('\b'); break;
        case 'f': out.push_back('\f'); break;
        case 'u': {
          if (pos_ + 4 > s_.size()) return std::nullopt;
          appendUtf8(out, static_cast<unsigned>(std::strtoul(std::string(s_.substr(pos_, 4)).c_str(), nullptr, 16)));
          pos_ += 4;
          break;
        }
        default: out.push_back(e);  // \" \\ \/
      }
    }
    return std::nullopt;
  }

  std::optional<JsonValue> parseArray(int depth) {
    ++pos_;
    JsonValue v;
    v.type = JsonValue::Type::Array;
    for (;;) {
      skipBlank();
      if (peek() == ']') {
        ++pos_;
        return v;
      }
      auto item = parseValue(depth + 1);
      if (!item) return std::nullopt;
      v.items.push_back(std::move(*item));
      skipBlank();
      if (peek() == ',') ++pos_;
      else if (peek() != ']') return std::nullopt;
    }
  }

  std::optional<JsonValue> parseObject(int depth) {
    ++pos_;
    JsonValue v;
    v.type = JsonValue::Type::Object;
    for (;;) {
      skipBlank();
      if (peek() == '}') {
        ++pos_;
        return v;
      }
      if (peek() != '"') return std::nullopt;
      auto key = parseString();
      if (!key) return std::nullopt;
      skipBlank();
      if (peek() != ':') return std::nullopt;
      ++pos_;
      skipBlank();
      auto value = parseValue(depth + 1);
      if (!value) return std::nullopt;
      v.fields.emplace_back(std::move(*key), std::move(*value));
      skipBlank();
      if (peek() == ',') ++pos_;
      else if (peek() != '}') return std::nullopt;
    }
  }
};

}  // namespace

std::optional<JsonValue> parseJson(std::string_view text) { return Parser(text).document(); }

}  // namespace skelton
