// Reads JSON as tsconfig.json allows it: comments and trailing commas accepted.
// Small and forgiving: used for project configuration files, never for data we produce.
#pragma once

#include <tuple>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace skelton {

class JsonValue {
 public:
  enum class Type { Null, Bool, Number, String, Array, Object };

  Type type = Type::Null;
  bool boolean = false;
  double number = 0;
  std::string text;                                       // String
  std::vector<JsonValue> items;                           // Array
  std::vector<std::pair<std::string, JsonValue>> fields;  // Object, in file order

  // Member of an object (last one wins, as in JavaScript), or nullptr.
  const JsonValue* get(std::string_view key) const;
  bool isString() const { return type == Type::String; }
  bool isObject() const { return type == Type::Object; }
  bool isArray() const { return type == Type::Array; }
};

// nullopt when the text is not readable JSON.
std::optional<JsonValue> parseJson(std::string_view text);

}  // namespace skelton
