// spec: NATIVE_STACK §7 (Adobe app identification table incl. Beta apps)
#include "tx/platform/adobe_apps.hpp"

#include "tx/base/strings.hpp"

namespace tx::platform {

std::string identify_adobe_app_win(std::string_view exe_name) {
  const std::string low = tx::to_lower_ascii(exe_name);
  if (low == "adobe premiere pro.exe" || low == "adobe premiere pro (beta).exe" ||
      tx::starts_with(low, "adobe premiere pro")) {
    return "premiere";
  }
  if (low == "afterfx.exe" || tx::starts_with(low, "afterfx")) {
    return "aftereffects";
  }
  if (low == "photoshop.exe" || tx::starts_with(low, "photoshop")) {
    return "photoshop";
  }
  if (low == "illustrator.exe" || tx::starts_with(low, "illustrator")) {
    return "illustrator";
  }
  if (low == "adobe audition.exe" || tx::starts_with(low, "adobe audition")) {
    return "audition";
  }
  if (low == "adobe media encoder.exe" || tx::starts_with(low, "adobe media encoder")) {
    return "mediaencoder";
  }
  return "other";
}

std::string identify_adobe_app_mac(std::string_view bundle_id) {
  const std::string low = tx::to_lower_ascii(bundle_id);
  if (tx::starts_with(low, "com.adobe.premierepro")) return "premiere";
  if (tx::starts_with(low, "com.adobe.aftereffects")) return "aftereffects";
  if (tx::starts_with(low, "com.adobe.photoshop")) return "photoshop";
  if (tx::starts_with(low, "com.adobe.illustrator")) return "illustrator";
  if (tx::starts_with(low, "com.adobe.audition")) return "audition";
  if (tx::starts_with(low, "com.adobe.ame")) return "mediaencoder";
  return "other";
}

bool is_adobe_app_id(std::string_view app_id) {
  return app_id == "premiere" || app_id == "aftereffects" || app_id == "photoshop" ||
         app_id == "illustrator" || app_id == "audition" || app_id == "mediaencoder";
}

} // namespace tx::platform
