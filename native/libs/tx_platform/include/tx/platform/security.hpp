// spec: NATIVE_STACK §7, ARCHITECTURE §4.2
#pragma once

#include <filesystem>

#include "tx/base/result.hpp"

namespace tx::platform {

Result<void> enforce_owner_only_file(const std::filesystem::path& path);
Result<void> enforce_owner_only_dir(const std::filesystem::path& path);
Result<bool> verify_owner_only_file(const std::filesystem::path& path);

} // namespace tx::platform
