// spec: NATIVE_STACK §7, ARCHITECTURE §4.5 (Adobe app identification table)
#pragma once

#include <string>
#include <string_view>

namespace tx::platform {

// Returns one of: "premiere" | "aftereffects" | "photoshop" | "illustrator" | "audition" | "mediaencoder" | "other"
std::string identify_adobe_app_win(std::string_view exe_name);
std::string identify_adobe_app_mac(std::string_view bundle_id);
bool is_adobe_app_id(std::string_view app_id);

} // namespace tx::platform
