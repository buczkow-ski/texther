// spec: NATIVE_STACK §7, BUILD_AND_INSTALL §5.3, ARCHITECTURE §4.4
#pragma once

#include <string>

namespace tx::platform {

// Returns "granted" | "denied" | "not-required"
std::string check_accessibility_permission();
bool prompt_accessibility_permission();

} // namespace tx::platform
