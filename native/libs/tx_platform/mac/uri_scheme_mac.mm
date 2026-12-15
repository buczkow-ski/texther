// spec: NATIVE_STACK §7 (macOS texther:// scheme is declared in Info.plist CFBundleURLTypes)
#include "tx/platform/uri_scheme.hpp"

namespace tx::platform {

Result<bool> register_uri_scheme(const std::filesystem::path&) {
  // Registered declaratively by LaunchServices via Info.plist CFBundleURLTypes.
  return true;
}

} // namespace tx::platform
