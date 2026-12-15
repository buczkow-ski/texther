// spec: NATIVE_STACK §7, ARCHITECTURE §4.2
#include "tx/platform/security.hpp"

#include "tx/base/fs.hpp"

namespace tx::platform {

Result<void> enforce_owner_only_file(const std::filesystem::path& path) {
  return tx::fs::set_owner_only(path, false);
}

Result<void> enforce_owner_only_dir(const std::filesystem::path& path) {
  return tx::fs::set_owner_only(path, true);
}

Result<bool> verify_owner_only_file(const std::filesystem::path& path) {
  return tx::fs::is_owner_only(path);
}

} // namespace tx::platform
