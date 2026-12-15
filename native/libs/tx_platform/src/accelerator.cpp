// spec: ARCHITECTURE §4.6, NATIVE_STACK §10 (Parity with src/core/input/accelerator.ts)
#include "tx/platform/accelerator.hpp"

#include <cstdlib>
#include <unordered_map>

#include "tx/base/strings.hpp"

namespace tx::platform {

namespace {

const std::unordered_map<std::string, std::string>& named_keys() {
  static const std::unordered_map<std::string, std::string> kMap = {
      {"space", "Space"},
      {"enter", "Enter"},
      {"tab", "Tab"},
      {"esc", "Esc"},
      {"backspace", "Backspace"},
      {"delete", "Delete"},
      {"up", "Up"},
      {"down", "Down"},
      {"left", "Left"},
      {"right", "Right"},
      {"home", "Home"},
      {"end", "End"},
      {"pageup", "PageUp"},
      {"pagedown", "PageDown"},
      {"comma", "Comma"},
      {"period", "Period"},
      {"slash", "Slash"},
      {"semicolon", "Semicolon"},
      {"quote", "Quote"},
      {"bracketleft", "BracketLeft"},
      {"bracketright", "BracketRight"},
      {"backslash", "Backslash"},
      {"minus", "Minus"},
      {"equal", "Equal"},
      {"backquote", "Backquote"},
  };
  return kMap;
}

std::string canonicalize_key(std::string_view raw) {
  if (raw.empty()) return {};
  if (raw.size() == 1) {
    const char c = raw[0];
    if (c >= 'A' && c <= 'Z') return std::string(1, c);
    if (c >= 'a' && c <= 'z') return std::string(1, static_cast<char>(c - 'a' + 'A'));
    if (c >= '0' && c <= '9') return std::string(1, c);
    return {};
  }

  const std::string low = tx::to_lower_ascii(raw);
  if (low.size() >= 2 && low[0] == 'f') {
    for (size_t i = 1; i < low.size(); ++i) {
      if (low[i] < '0' || low[i] > '9') return {};
    }
    const int n = std::atoi(low.c_str() + 1);
    if (n >= 1 && n <= 24) return "F" + std::to_string(n);
    return {};
  }

  if (low.size() == 4 && low.substr(0, 3) == "num" && low[3] >= '0' && low[3] <= '9') {
    return std::string("Num") + low[3];
  }

  const auto& map = named_keys();
  const auto it = map.find(low);
  if (it != map.end()) return it->second;
  return {};
}

} // namespace

std::string Accelerator::canonical() const {
  std::string out;
  if (ctrl) out += "Ctrl+";
  if (alt) out += "Alt+";
  if (shift) out += "Shift+";
  if (cmd) out += "Cmd+";
  out += key;
  return out;
}

Result<Accelerator> parse_accelerator(std::string_view input) {
  const std::string trimmed = tx::trim_ascii(input);
  if (trimmed.empty()) return make_error("BAD_REQUEST", "Empty accelerator");

  const auto parts = tx::split(trimmed, '+');
  if (parts.empty()) return make_error("BAD_REQUEST", "Empty accelerator");

  Accelerator acc;
  for (size_t i = 0; i < parts.size(); ++i) {
    if (parts[i].empty()) return make_error("BAD_REQUEST", "Empty token in accelerator");
    const std::string low = tx::to_lower_ascii(parts[i]);
    const bool is_last = (i + 1 == parts.size());

    if (!is_last) {
      if (low == "ctrl") {
        if (acc.ctrl) return make_error("BAD_REQUEST", "Duplicate Ctrl modifier");
        acc.ctrl = true;
      } else if (low == "alt" || low == "opt") {
        if (acc.alt) return make_error("BAD_REQUEST", "Duplicate Alt/Opt modifier");
        acc.alt = true;
      } else if (low == "shift") {
        if (acc.shift) return make_error("BAD_REQUEST", "Duplicate Shift modifier");
        acc.shift = true;
      } else if (low == "cmd" || low == "meta") {
        if (acc.cmd) return make_error("BAD_REQUEST", "Duplicate Cmd/Meta modifier");
        acc.cmd = true;
      } else {
        return make_error("BAD_REQUEST", "Unknown modifier: " + parts[i]);
      }
    } else {
      // Last token must be a valid key (not a bare modifier)
      if (low == "ctrl" || low == "alt" || low == "opt" || low == "shift" || low == "cmd" || low == "meta") {
        return make_error("BAD_REQUEST", "Accelerator missing key");
      }
      const std::string k = canonicalize_key(parts[i]);
      if (k.empty()) return make_error("BAD_REQUEST", "Invalid accelerator key: " + parts[i]);
      acc.key = k;
    }
  }
  return acc;
}

uint32_t accelerator_key_to_win_vk(std::string_view key) {
  if (key.size() == 1) {
    const char c = key[0];
    if ((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) return static_cast<uint32_t>(c);
  }
  if (key.size() >= 2 && key[0] == 'F') {
    const int n = std::atoi(std::string(key.substr(1)).c_str());
    if (n >= 1 && n <= 24) return static_cast<uint32_t>(0x70 + (n - 1));
  }
  if (key.size() == 4 && key.substr(0, 3) == "Num" && key[3] >= '0' && key[3] <= '9') {
    return static_cast<uint32_t>(0x60 + (key[3] - '0'));
  }
  if (key == "Space") return 0x20;
  if (key == "Enter") return 0x0D;
  if (key == "Tab") return 0x09;
  if (key == "Esc") return 0x1B;
  if (key == "Backspace") return 0x08;
  if (key == "Delete") return 0x2E;
  if (key == "Up") return 0x26;
  if (key == "Down") return 0x28;
  if (key == "Left") return 0x25;
  if (key == "Right") return 0x27;
  if (key == "Home") return 0x24;
  if (key == "End") return 0x23;
  if (key == "PageUp") return 0x21;
  if (key == "PageDown") return 0x22;
  if (key == "Comma") return 0xBC;
  if (key == "Period") return 0xBE;
  if (key == "Slash") return 0xBF;
  if (key == "Semicolon") return 0xBA;
  if (key == "Quote") return 0xDE;
  if (key == "BracketLeft") return 0xDB;
  if (key == "BracketRight") return 0xDD;
  if (key == "Backslash") return 0xDC;
  if (key == "Minus") return 0xBD;
  if (key == "Equal") return 0xBB;
  if (key == "Backquote") return 0xC0;
  return 0;
}

uint32_t accelerator_key_to_mac_keycode(std::string_view key) {
  static const std::unordered_map<std::string, uint32_t> kMac = {
      {"A", 0x00}, {"S", 0x01}, {"D", 0x02}, {"F", 0x03}, {"H", 0x04}, {"G", 0x05}, {"Z", 0x06}, {"X", 0x07},
      {"C", 0x08}, {"V", 0x09}, {"B", 0x0B}, {"Q", 0x0C}, {"W", 0x0D}, {"E", 0x0E}, {"R", 0x0F}, {"Y", 0x10},
      {"T", 0x11}, {"1", 0x12}, {"2", 0x13}, {"3", 0x14}, {"4", 0x15}, {"6", 0x16}, {"5", 0x17}, {"Equal", 0x18},
      {"9", 0x19}, {"7", 0x1A}, {"Minus", 0x1B}, {"8", 0x1C}, {"0", 0x1D}, {"BracketRight", 0x1E}, {"O", 0x1F},
      {"U", 0x20}, {"BracketLeft", 0x21}, {"I", 0x22}, {"P", 0x23}, {"Enter", 0x24}, {"L", 0x25}, {"J", 0x26},
      {"Quote", 0x27}, {"K", 0x28}, {"Semicolon", 0x29}, {"Backslash", 0x2A}, {"Comma", 0x2B}, {"Slash", 0x2C},
      {"N", 0x2D}, {"M", 0x2E}, {"Period", 0x2F}, {"Tab", 0x30}, {"Space", 0x31}, {"Backquote", 0x32},
      {"Backspace", 0x33}, {"Esc", 0x35}, {"Delete", 0x75}, {"Home", 0x73}, {"End", 0x77}, {"PageUp", 0x74},
      {"PageDown", 0x79}, {"Left", 0x7B}, {"Right", 0x7C}, {"Down", 0x7D}, {"Up", 0x7E},
      {"F1", 0x7A}, {"F2", 0x78}, {"F3", 0x63}, {"F4", 0x76}, {"F5", 0x60}, {"F6", 0x61}, {"F7", 0x62},
      {"F8", 0x64}, {"F9", 0x65}, {"F10", 0x6D}, {"F11", 0x67}, {"F12", 0x6F},
      {"Num0", 0x52}, {"Num1", 0x53}, {"Num2", 0x54}, {"Num3", 0x55}, {"Num4", 0x56},
      {"Num5", 0x57}, {"Num6", 0x58}, {"Num7", 0x59}, {"Num8", 0x5B}, {"Num9", 0x5C},
  };
  const auto it = kMac.find(std::string(key));
  return it == kMac.end() ? 0xFFFFU : it->second;
}

} // namespace tx::platform
