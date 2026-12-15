// spec: NATIVE_STACK §1, §2, §10
#pragma once

#include <cstdint>
#include <map>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

#include "tx/base/result.hpp"

namespace tx::json {

class Value {
public:
  using Object = std::map<std::string, Value>;
  using Array = std::vector<Value>;

  enum class Type { Null, Bool, Number, String, Array, Object };

  Value() : data_(std::monostate{}) {}
  Value(std::nullptr_t) : data_(std::monostate{}) {}
  Value(bool b) : data_(b) {}
  Value(int i) : data_(static_cast<double>(i)) {}
  Value(int64_t i) : data_(static_cast<double>(i)) {}
  Value(uint64_t i) : data_(static_cast<double>(i)) {}
  Value(double d) : data_(d) {}
  Value(const char* s) : data_(std::string(s ? s : "")) {}
  Value(std::string s) : data_(std::move(s)) {}
  Value(std::string_view s) : data_(std::string(s)) {}
  Value(Array a) : data_(std::move(a)) {}
  Value(Object o) : data_(std::move(o)) {}

  static Value array() { return Value(Array{}); }
  static Value object() { return Value(Object{}); }

  [[nodiscard]] Type type() const noexcept;
  [[nodiscard]] bool is_null() const noexcept { return std::holds_alternative<std::monostate>(data_); }
  [[nodiscard]] bool is_bool() const noexcept { return std::holds_alternative<bool>(data_); }
  [[nodiscard]] bool is_number() const noexcept { return std::holds_alternative<double>(data_); }
  [[nodiscard]] bool is_string() const noexcept { return std::holds_alternative<std::string>(data_); }
  [[nodiscard]] bool is_array() const noexcept { return std::holds_alternative<Array>(data_); }
  [[nodiscard]] bool is_object() const noexcept { return std::holds_alternative<Object>(data_); }

  [[nodiscard]] bool as_bool(bool fallback = false) const noexcept;
  [[nodiscard]] double as_number(double fallback = 0.0) const noexcept;
  [[nodiscard]] int64_t as_int(int64_t fallback = 0) const noexcept;
  [[nodiscard]] const std::string& as_string() const;
  [[nodiscard]] std::string as_string_or(std::string_view fallback) const;
  [[nodiscard]] const Array& as_array() const;
  [[nodiscard]] Array& as_array();
  [[nodiscard]] const Object& as_object() const;
  [[nodiscard]] Object& as_object();

  [[nodiscard]] bool contains(const std::string& key) const;
  [[nodiscard]] const Value* find(const std::string& key) const;
  Value& operator[](const std::string& key);

  bool operator==(const Value& other) const = default;

private:
  std::variant<std::monostate, bool, double, std::string, Array, Object> data_;
};

Result<Value> parse(std::string_view input, int max_depth = 64);
std::string stringify(const Value& value, int indent = 0);
std::string escape_string(std::string_view s);

} // namespace tx::json
