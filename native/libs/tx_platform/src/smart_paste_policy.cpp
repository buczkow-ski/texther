// spec: NATIVE_STACK §7, FEATURES §10.2, PLAN Phase 15
#include "tx/platform/smart_paste_policy.hpp"

#include "tx/platform/accelerator.hpp"

namespace tx::platform {

SmartPasteDecision evaluate_smart_paste(const SmartPasteInput& input) {
  if (!input.feature_enabled) return {false, "disabled"};
  if (!input.premiere_foreground) return {false, "premiere-not-foreground"};
  if (input.text_field_focused) return {false, "text-field-focused"};
  if (!input.clipboard_has_image) return {false, "clipboard-no-image"};

  auto cfg = parse_accelerator(input.configured_accelerator);
  auto pressed = parse_accelerator(input.pressed_accelerator);
  if (!cfg || !pressed) return {false, "invalid-accelerator"};
  if (cfg.value() != pressed.value()) return {false, "accelerator-mismatch"};

  return {true, "intercept"};
}

} // namespace tx::platform
