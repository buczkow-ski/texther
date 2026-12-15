// spec: NATIVE_STACK §1
#include "tx/base/strings.hpp"

#include <algorithm>
#include <cctype>

#ifdef _WIN32
#include <windows.h>
#endif

namespace tx {

std::wstring to_wide(std::string_view utf8) {
  if (utf8.empty()) return {};
#ifdef _WIN32
  int len = MultiByteToWideChar(CP_UTF8, 0, utf8.data(), static_cast<int>(utf8.size()), nullptr, 0);
  if (len <= 0) return {};
  std::wstring out(static_cast<size_t>(len), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, utf8.data(), static_cast<int>(utf8.size()), out.data(), len);
  return out;
#else
  std::wstring out;
  size_t pos = 0;
  while (pos < utf8.size()) {
    uint32_t cp = 0;
    if (!decode_utf8_char(utf8, pos, cp)) {
      out.push_back(static_cast<wchar_t>(0xFFFD));
      ++pos;
    } else {
      out.push_back(static_cast<wchar_t>(cp));
    }
  }
  return out;
#endif
}

std::string from_wide(std::wstring_view wide) {
  if (wide.empty()) return {};
#ifdef _WIN32
  int len = WideCharToMultiByte(CP_UTF8, 0, wide.data(), static_cast<int>(wide.size()), nullptr, 0, nullptr, nullptr);
  if (len <= 0) return {};
  std::string out(static_cast<size_t>(len), '\0');
  WideCharToMultiByte(CP_UTF8, 0, wide.data(), static_cast<int>(wide.size()), out.data(), len, nullptr, nullptr);
  return out;
#else
  std::string out;
  for (wchar_t ch : wide) {
    append_utf8(out, static_cast<uint32_t>(ch));
  }
  return out;
#endif
}

std::filesystem::path path_from_utf8(std::string_view utf8) {
#ifdef _WIN32
  std::u8string u8(reinterpret_cast<const char8_t*>(utf8.data()), utf8.size());
  return std::filesystem::path(u8);
#else
  return std::filesystem::path(std::string(utf8));
#endif
}

std::string path_to_utf8(const std::filesystem::path& p) {
  auto u8 = p.u8string();
  return std::string(reinterpret_cast<const char*>(u8.data()), u8.size());
}

std::string to_lower_ascii(std::string_view s) {
  std::string out;
  out.reserve(s.size());
  for (char ch : s) {
    out.push_back(static_cast<char>(std::tolower(static_cast<unsigned char>(ch))));
  }
  return out;
}

std::string to_upper_ascii(std::string_view s) {
  std::string out;
  out.reserve(s.size());
  for (char ch : s) {
    out.push_back(static_cast<char>(std::toupper(static_cast<unsigned char>(ch))));
  }
  return out;
}

std::string trim_ascii(std::string_view s) {
  size_t b = 0;
  while (b < s.size() && (s[b] == ' ' || s[b] == '\t' || s[b] == '\r' || s[b] == '\n')) ++b;
  size_t e = s.size();
  while (e > b && (s[e - 1] == ' ' || s[e - 1] == '\t' || s[e - 1] == '\r' || s[e - 1] == '\n')) --e;
  return std::string(s.substr(b, e - b));
}

std::vector<std::string> split(std::string_view s, char delim) {
  std::vector<std::string> parts;
  size_t start = 0;
  while (start <= s.size()) {
    size_t idx = s.find(delim, start);
    if (idx == std::string_view::npos) {
      parts.emplace_back(s.substr(start));
      break;
    }
    parts.emplace_back(s.substr(start, idx - start));
    start = idx + 1;
  }
  return parts;
}

bool starts_with(std::string_view s, std::string_view prefix) {
  return s.size() >= prefix.size() && s.substr(0, prefix.size()) == prefix;
}

bool ends_with(std::string_view s, std::string_view suffix) {
  return s.size() >= suffix.size() && s.substr(s.size() - suffix.size()) == suffix;
}

bool decode_utf8_char(std::string_view s, size_t& pos, uint32_t& codepoint) {
  if (pos >= s.size()) return false;
  const uint8_t b0 = static_cast<uint8_t>(s[pos]);
  if (b0 < 0x80) {
    codepoint = b0;
    pos += 1;
    return true;
  }
  if ((b0 & 0xE0) == 0xC0) {
    if (pos + 1 >= s.size()) return false;
    const uint8_t b1 = static_cast<uint8_t>(s[pos + 1]);
    if ((b1 & 0xC0) != 0x80) return false;
    uint32_t cp = (static_cast<uint32_t>(b0 & 0x1F) << 6) | static_cast<uint32_t>(b1 & 0x3F);
    if (cp < 0x80) return false;
    codepoint = cp;
    pos += 2;
    return true;
  }
  if ((b0 & 0xF0) == 0xE0) {
    if (pos + 2 >= s.size()) return false;
    const uint8_t b1 = static_cast<uint8_t>(s[pos + 1]);
    const uint8_t b2 = static_cast<uint8_t>(s[pos + 2]);
    if ((b1 & 0xC0) != 0x80 || (b2 & 0xC0) != 0x80) return false;
    uint32_t cp = (static_cast<uint32_t>(b0 & 0x0F) << 12) |
                  (static_cast<uint32_t>(b1 & 0x3F) << 6) |
                  static_cast<uint32_t>(b2 & 0x3F);
    if (cp < 0x800 || (cp >= 0xD800 && cp <= 0xDFFF)) return false;
    codepoint = cp;
    pos += 3;
    return true;
  }
  if ((b0 & 0xF8) == 0xF0) {
    if (pos + 3 >= s.size()) return false;
    const uint8_t b1 = static_cast<uint8_t>(s[pos + 1]);
    const uint8_t b2 = static_cast<uint8_t>(s[pos + 2]);
    const uint8_t b3 = static_cast<uint8_t>(s[pos + 3]);
    if ((b1 & 0xC0) != 0x80 || (b2 & 0xC0) != 0x80 || (b3 & 0xC0) != 0x80) return false;
    uint32_t cp = (static_cast<uint32_t>(b0 & 0x07) << 18) |
                  (static_cast<uint32_t>(b1 & 0x3F) << 12) |
                  (static_cast<uint32_t>(b2 & 0x3F) << 6) |
                  static_cast<uint32_t>(b3 & 0x3F);
    if (cp < 0x10000 || cp > 0x10FFFF) return false;
    codepoint = cp;
    pos += 4;
    return true;
  }
  return false;
}

bool is_valid_utf8(std::string_view s) {
  size_t pos = 0;
  uint32_t cp = 0;
  while (pos < s.size()) {
    if (!decode_utf8_char(s, pos, cp)) return false;
  }
  return true;
}

void append_utf8(std::string& out, uint32_t cp) {
  if (cp <= 0x7F) {
    out.push_back(static_cast<char>(cp));
  } else if (cp <= 0x7FF) {
    out.push_back(static_cast<char>(0xC0 | ((cp >> 6) & 0x1F)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  } else if (cp <= 0xFFFF) {
    out.push_back(static_cast<char>(0xE0 | ((cp >> 12) & 0x0F)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  } else if (cp <= 0x10FFFF) {
    out.push_back(static_cast<char>(0xF0 | ((cp >> 18) & 0x07)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  }
}

} // namespace tx
