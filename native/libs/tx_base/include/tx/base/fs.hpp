// spec: NATIVE_STACK §2, §7, ARCHITECTURE §4.2, §6
#pragma once

#include <cstdint>
#include <filesystem>
#include <span>
#include <string>
#include <string_view>
#include <vector>

#include "tx/base/result.hpp"

namespace tx::fs {

Result<std::string> read_text(const std::filesystem::path& path);
Result<std::vector<uint8_t>> read_bytes(const std::filesystem::path& path);

// Writes to temp file, flushes/fsyncs, sets optional owner-only permissions, and renames atomically.
Result<void> write_atomic(const std::filesystem::path& path,
                          std::span<const uint8_t> data,
                          bool owner_only = false);
Result<void> write_text_atomic(const std::filesystem::path& path,
                               std::string_view text,
                               bool owner_only = false);

Result<void> ensure_dir(const std::filesystem::path& dir, bool owner_only = false);
Result<void> set_owner_only(const std::filesystem::path& path, bool is_dir = false);
Result<bool> is_owner_only(const std::filesystem::path& path);

// Rejects \\?\ device paths, UNC paths unless allow_unc, and relative paths.
Result<std::filesystem::path> validate_payload_path(std::string_view raw_path, bool allow_unc = false);

// Computes SHA-256 hex digest of a file (streaming).
Result<std::string> sha256_file(const std::filesystem::path& path);

} // namespace tx::fs
