// spec: NATIVE_STACK §1
#pragma once

#include <cstdint>
#include <filesystem>
#include <string>
#include <string_view>
#include <vector>

namespace tx {

std::wstring to_wide(std::string_view utf8);
std::string from_wide(std::wstring_view wide);

std::filesystem::path path_from_utf8(std::string_view utf8);
std::string path_to_utf8(const std::filesystem::path& p);

std::string to_lower_ascii(std::string_view s);
std::string to_upper_ascii(std::string_view s);
std::string trim_ascii(std::string_view s);
std::vector<std::string> split(std::string_view s, char delim);
bool starts_with(std::string_view s, std::string_view prefix);
bool ends_with(std::string_view s, std::string_view suffix);

// UTF-8 helpers (used by JSON, word assembler, Polish text handling)
bool is_valid_utf8(std::string_view s);
// Decodes one UTF-8 codepoint starting at pos; returns false if incomplete/invalid.
bool decode_utf8_char(std::string_view s, size_t& pos, uint32_t& codepoint);
void append_utf8(std::string& out, uint32_t codepoint);

} // namespace tx
