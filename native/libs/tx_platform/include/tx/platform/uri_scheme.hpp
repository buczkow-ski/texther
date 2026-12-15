// spec: NATIVE_STACK §7, ARCHITECTURE §4.4
#pragma once

#include <filesystem>

#include "tx/base/result.hpp"

namespace tx::platform {

// Registers texther:// URI scheme under HKCU on Windows; no-op returning true on macOS (Info.plist).
Result<bool> register_uri_scheme(const std::filesystem::path& exe_path);

} // namespace tx::platform
