// spec: NATIVE_STACK §7 (Windows does not require Accessibility permission)
#include "tx/platform/permissions.hpp"

namespace tx::platform {

std::string check_accessibility_permission() {
  return "not-required";
}

bool prompt_accessibility_permission() {
  return true;
}

} // namespace tx::platform
