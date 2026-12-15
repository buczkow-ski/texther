// spec: NATIVE_STACK §7, ARCHITECTURE §4.2, §4.4
#pragma once

#include <cstdint>
#include <string_view>

#include "tx/base/result.hpp"

namespace tx::platform {

// Sends a validated accelerator keystroke to the foreground Adobe app (rate-limited by caller).
Result<void> send_keystroke(std::string_view accelerator, uint32_t target_pid = 0);

} // namespace tx::platform
