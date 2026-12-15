// spec: NATIVE_STACK §1, §2, §10 (Full RFC 8259 recursive-descent UTF-8 JSON parser/serializer)
#include "tx/base/json.hpp"

#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <limits>
#include <sstream>

#include "tx/base/strings.hpp"

namespace tx::json {

Value::Type Value::type() const noexcept {
  if (is_null()) return Type::Null;
  if (is_bool()) return Type::Bool;
  if (is_number()) return Type::Number;
  if (is_string()) return Type::String;
  if (is_array()) return Type::Array;
  return Type::Object;
}

bool Value::as_bool(bool fallback) const noexcept {
  return is_bool() ? std::get<bool>(data_) : fallback;
}

double Value::as_number(double fallback) const noexcept {
  return is_number() ? std::get<double>(data_) : fallback;
}

int64_t Value::as_int(int64_t fallback) const noexcept {
  if (!is_number()) return fallback;
  return static_cast<int64_t>(std::get<double>(data_));
}

const std::string& Value::as_string() const {
  return std::get<std::string>(data_);
}

std::string Value::as_string_or(std::string_view fallback) const {
  return is_string() ? std::get<std::string>(data_) : std::string(fallback);
}

const Value::Array& Value::as_array() const { return std::get<Array>(data_); }
Value::Array& Value::as_array() { return std::get<Array>(data_); }
const Value::Object& Value::as_object() const { return std::get<Object>(data_); }
Value::Object& Value::as_object() { return std::get<Object>(data_); }

bool Value::contains(const std::string& key) const {
  if (!is_object()) return false;
  return std::get<Object>(data_).count(key) > 0;
}

const Value* Value::find(const std::string& key) const {
  if (!is_object()) return nullptr;
  const auto& obj = std::get<Object>(data_);
  auto it = obj.find(key);
  return it == obj.end() ? nullptr : &it->second;
}

Value& Value::operator[](const std::string& key) {
  if (!is_object()) data_ = Object{};
  return std::get<Object>(data_)[key];
}

namespace {

class Parser {
public:
  Parser(std::string_view src, int max_depth) : s_(src), max_depth_(max_depth) {}

  Result<Value> parse_root() {
    skip_ws();
    auto val = parse_value(0);
    if (!val) return val;
    skip_ws();
    if (pos_ != s_.size()) {
      return make_error("BAD_REQUEST", "Trailing characters after JSON value");
    }
    return val;
  }

private:
  void skip_ws() {
    while (pos_ < s_.size()) {
      const char c = s_[pos_];
      if (c == ' ' || c == '\t' || c == '\r' || c == '\n') {
        ++pos_;
      } else {
        break;
      }
    }
  }

  Result<Value> parse_value(int depth) {
    if (depth > max_depth_) {
      return make_error("BAD_REQUEST", "JSON nesting depth exceeded");
    }
    skip_ws();
    if (pos_ >= s_.size()) return make_error("BAD_REQUEST", "Unexpected end of JSON input");
    const char c = s_[pos_];
    if (c == 'n') return parse_literal("null", Value(nullptr));
    if (c == 't') return parse_literal("true", Value(true));
    if (c == 'f') return parse_literal("false", Value(false));
    if (c == '"') {
      auto str = parse_string();
      if (!str) return str.error();
      return Value(std::move(str.value()));
    }
    if (c == '[') return parse_array(depth + 1);
    if (c == '{') return parse_object(depth + 1);
    if (c == '-' || (c >= '0' && c <= '9')) return parse_number();
    return make_error("BAD_REQUEST", "Unexpected token in JSON");
  }

  Result<Value> parse_literal(std::string_view lit, Value val) {
    if (s_.substr(pos_, lit.size()) != lit) {
      return make_error("BAD_REQUEST", "Invalid JSON literal");
    }
    pos_ += lit.size();
    return val;
  }

  static int hex_val(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return 10 + (c - 'a');
    if (c >= 'A' && c <= 'F') return 10 + (c - 'A');
    return -1;
  }

  Result<uint32_t> parse_hex4() {
    if (pos_ + 4 > s_.size()) return make_error("BAD_REQUEST", "Truncated \\u escape");
    uint32_t v = 0;
    for (int i = 0; i < 4; ++i) {
      const int h = hex_val(s_[pos_++]);
      if (h < 0) return make_error("BAD_REQUEST", "Invalid hex digit in \\u escape");
      v = (v << 4) | static_cast<uint32_t>(h);
    }
    return v;
  }

  Result<std::string> parse_string() {
    if (pos_ >= s_.size() || s_[pos_] != '"') {
      return make_error("BAD_REQUEST", "Expected string opening quote");
    }
    ++pos_;
    std::string out;
    while (pos_ < s_.size()) {
      const unsigned char c = static_cast<unsigned char>(s_[pos_]);
      if (c == '"') {
        ++pos_;
        if (!is_valid_utf8(out)) return make_error("BAD_REQUEST", "Invalid UTF-8 in JSON string");
        return out;
      }
      if (c < 0x20) {
        return make_error("BAD_REQUEST", "Unescaped control character in JSON string");
      }
      if (c == '\\') {
        ++pos_;
        if (pos_ >= s_.size()) return make_error("BAD_REQUEST", "Unterminated escape in JSON string");
        const char esc = s_[pos_++];
        switch (esc) {
          case '"': out.push_back('"'); break;
          case '\\': out.push_back('\\'); break;
          case '/': out.push_back('/'); break;
          case 'b': out.push_back('\b'); break;
          case 'f': out.push_back('\f'); break;
          case 'n': out.push_back('\n'); break;
          case 'r': out.push_back('\r'); break;
          case 't': out.push_back('\t'); break;
          case 'u': {
            auto cp_res = parse_hex4();
            if (!cp_res) return cp_res.error();
            uint32_t cp = cp_res.value();
            if (cp >= 0xD800 && cp <= 0xDBFF) {
              if (pos_ + 2 > s_.size() || s_[pos_] != '\\' || s_[pos_ + 1] != 'u') {
                return make_error("BAD_REQUEST", "Unpaired high surrogate in JSON string");
              }
              pos_ += 2;
              auto low_res = parse_hex4();
              if (!low_res) return low_res.error();
              const uint32_t low = low_res.value();
              if (low < 0xDC00 || low > 0xDFFF) {
                return make_error("BAD_REQUEST", "Invalid low surrogate in JSON string");
              }
              cp = 0x10000U + (((cp - 0xD800U) << 10) | (low - 0xDC00U));
            } else if (cp >= 0xDC00 && cp <= 0xDFFF) {
              return make_error("BAD_REQUEST", "Unpaired low surrogate in JSON string");
            }
            append_utf8(out, cp);
            break;
          }
          default:
            return make_error("BAD_REQUEST", "Unknown escape sequence in JSON string");
        }
      } else {
        out.push_back(static_cast<char>(c));
        ++pos_;
      }
    }
    return make_error("BAD_REQUEST", "Unterminated JSON string");
  }

  Result<Value> parse_number() {
    const size_t start = pos_;
    if (s_[pos_] == '-') ++pos_;
    if (pos_ >= s_.size()) return make_error("BAD_REQUEST", "Invalid JSON number");
    if (s_[pos_] == '0') {
      ++pos_;
      if (pos_ < s_.size() && s_[pos_] >= '0' && s_[pos_] <= '9') {
        return make_error("BAD_REQUEST", "Leading zeros are not allowed in JSON numbers");
      }
    } else if (s_[pos_] >= '1' && s_[pos_] <= '9') {
      while (pos_ < s_.size() && s_[pos_] >= '0' && s_[pos_] <= '9') ++pos_;
    } else {
      return make_error("BAD_REQUEST", "Invalid JSON number");
    }

    if (pos_ < s_.size() && s_[pos_] == '.') {
      ++pos_;
      if (pos_ >= s_.size() || s_[pos_] < '0' || s_[pos_] > '9') {
        return make_error("BAD_REQUEST", "Expected digit after decimal point");
      }
      while (pos_ < s_.size() && s_[pos_] >= '0' && s_[pos_] <= '9') ++pos_;
    }

    if (pos_ < s_.size() && (s_[pos_] == 'e' || s_[pos_] == 'E')) {
      ++pos_;
      if (pos_ < s_.size() && (s_[pos_] == '+' || s_[pos_] == '-')) ++pos_;
      if (pos_ >= s_.size() || s_[pos_] < '0' || s_[pos_] > '9') {
        return make_error("BAD_REQUEST", "Expected digit in exponent");
      }
      while (pos_ < s_.size() && s_[pos_] >= '0' && s_[pos_] <= '9') ++pos_;
    }

    const std::string num_str(s_.substr(start, pos_ - start));
    char* end_ptr = nullptr;
    const double val = std::strtod(num_str.c_str(), &end_ptr);
    if (!end_ptr || static_cast<size_t>(end_ptr - num_str.c_str()) != num_str.size() || !std::isfinite(val)) {
      return make_error("BAD_REQUEST", "JSON number out of range");
    }
    return Value(val);
  }

  Result<Value> parse_array(int depth) {
    ++pos_; // skip '['
    Value::Array arr;
    skip_ws();
    if (pos_ < s_.size() && s_[pos_] == ']') {
      ++pos_;
      return Value(std::move(arr));
    }
    while (true) {
      auto elem = parse_value(depth);
      if (!elem) return elem.error();
      arr.push_back(std::move(elem.value()));
      skip_ws();
      if (pos_ >= s_.size()) return make_error("BAD_REQUEST", "Unterminated JSON array");
      if (s_[pos_] == ']') {
        ++pos_;
        return Value(std::move(arr));
      }
      if (s_[pos_] != ',') return make_error("BAD_REQUEST", "Expected ',' or ']' in JSON array");
      ++pos_;
    }
  }

  Result<Value> parse_object(int depth) {
    ++pos_; // skip '{'
    Value::Object obj;
    skip_ws();
    if (pos_ < s_.size() && s_[pos_] == '}') {
      ++pos_;
      return Value(std::move(obj));
    }
    while (true) {
      skip_ws();
      auto key = parse_string();
      if (!key) return key.error();
      skip_ws();
      if (pos_ >= s_.size() || s_[pos_] != ':') {
        return make_error("BAD_REQUEST", "Expected ':' after object key");
      }
      ++pos_;
      auto val = parse_value(depth);
      if (!val) return val.error();
      obj[std::move(key.value())] = std::move(val.value());
      skip_ws();
      if (pos_ >= s_.size()) return make_error("BAD_REQUEST", "Unterminated JSON object");
      if (s_[pos_] == '}') {
        ++pos_;
        return Value(std::move(obj));
      }
      if (s_[pos_] != ',') return make_error("BAD_REQUEST", "Expected ',' or '}' in JSON object");
      ++pos_;
    }
  }

  std::string_view s_;
  size_t pos_ = 0;
  int max_depth_ = 64;
};

void write_indent(std::string& out, int spaces) {
  out.append(static_cast<size_t>(spaces), ' ');
}

void serialize_value(const Value& v, std::string& out, int indent, int level) {
  switch (v.type()) {
    case Value::Type::Null:
      out += "null";
      return;
    case Value::Type::Bool:
      out += v.as_bool() ? "true" : "false";
      return;
    case Value::Type::Number: {
      const double d = v.as_number();
      if (!std::isfinite(d)) {
        out += "null";
        return;
      }
      if (d == 0.0) {
        out += "0";
        return;
      }
      double intpart = 0.0;
      if (std::modf(d, &intpart) == 0.0 && d >= -9007199254740991.0 && d <= 9007199254740991.0) {
        out += std::to_string(static_cast<int64_t>(intpart));
        return;
      }
      char buf[64];
      std::snprintf(buf, sizeof(buf), "%.17g", d);
      out += buf;
      return;
    }
    case Value::Type::String:
      out += escape_string(v.as_string());
      return;
    case Value::Type::Array: {
      const auto& arr = v.as_array();
      if (arr.empty()) {
        out += "[]";
        return;
      }
      out.push_back('[');
      for (size_t i = 0; i < arr.size(); ++i) {
        if (i > 0) out.push_back(',');
        if (indent > 0) {
          out.push_back('\n');
          write_indent(out, (level + 1) * indent);
        }
        serialize_value(arr[i], out, indent, level + 1);
      }
      if (indent > 0) {
        out.push_back('\n');
        write_indent(out, level * indent);
      }
      out.push_back(']');
      return;
    }
    case Value::Type::Object: {
      const auto& obj = v.as_object();
      if (obj.empty()) {
        out += "{}";
        return;
      }
      out.push_back('{');
      bool first = true;
      for (const auto& [k, val] : obj) {
        if (!first) out.push_back(',');
        first = false;
        if (indent > 0) {
          out.push_back('\n');
          write_indent(out, (level + 1) * indent);
        }
        out += escape_string(k);
        out += (indent > 0) ? ": " : ":";
        serialize_value(val, out, indent, level + 1);
      }
      if (indent > 0) {
        out.push_back('\n');
        write_indent(out, level * indent);
      }
      out.push_back('}');
      return;
    }
  }
}

} // namespace

Result<Value> parse(std::string_view input, int max_depth) {
  Parser p(input, max_depth);
  return p.parse_root();
}

std::string escape_string(std::string_view s) {
  std::string out;
  out.reserve(s.size() + 2);
  out.push_back('"');
  for (char ch : s) {
    const auto c = static_cast<unsigned char>(ch);
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (c < 0x20) {
          char buf[8];
          std::snprintf(buf, sizeof(buf), "\\u%04x", static_cast<unsigned>(c));
          out += buf;
        } else {
          out.push_back(static_cast<char>(c));
        }
    }
  }
  out.push_back('"');
  return out;
}

std::string stringify(const Value& value, int indent) {
  std::string out;
  serialize_value(value, out, indent, 0);
  return out;
}

} // namespace tx::json
