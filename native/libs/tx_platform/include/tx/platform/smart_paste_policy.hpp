// spec: NATIVE_STACK §7, PLAN Phase 15 (Portable Smart Paste decision logic)
#pragma once

#include <string>
#include <string_view>

namespace tx::platform {

struct SmartPasteInput {
  bool feature_enabled = false;
  bool premiere_foreground = false;
  bool text_field_focused = false;
  bool clipboard_has_image = false;
  std::string configured_accelerator = "Ctrl+V";
  std::string pressed_accelerator;
};

struct SmartPasteDecision {
  bool intercept = false;
  std::string reason;
};

SmartPasteDecision evaluate_smart_paste(const SmartPasteInput& input);

} // namespace tx::platform
