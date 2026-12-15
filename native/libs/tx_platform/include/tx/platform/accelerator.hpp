// spec: ARCHITECTURE §4.6, NATIVE_STACK §10 (Shared grammar with src/core/input/accelerator.ts)
#pragma once

#include <cstdint>
#include <string>
#include <string_view>

#include "tx/base/result.hpp"

namespace tx::platform {

struct Accelerator {
  bool ctrl = false;
  bool alt = false;   // Opt aliases to Alt
  bool shift = false;
  bool cmd = false;   // Meta aliases to Cmd
  std::string key;    // Canonical key name (e.g. "Space", "A", "F12", "Num0")

  [[nodiscard]] std::string canonical() const;
  bool operator==(const Accelerator&) const = default;
};

Result<Accelerator> parse_accelerator(std::string_view input);

// Platform keycode mappings (isolated & unit-tested per PLAN Phase 15)
uint32_t accelerator_key_to_win_vk(std::string_view key);
uint32_t accelerator_key_to_mac_keycode(std::string_view key);

} // namespace tx::platform
