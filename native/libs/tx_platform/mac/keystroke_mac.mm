// spec: NATIVE_STACK §7, ARCHITECTURE §4.2, §4.4 (macOS CGEventCreateKeyboardEvent + CGEventPostToPid)
#include "tx/platform/keystroke.hpp"

#import <ApplicationServices/ApplicationServices.h>

#include "tx/platform/accelerator.hpp"
#include "tx/platform/permissions.hpp"

namespace tx::platform {

Result<void> send_keystroke(std::string_view accelerator, uint32_t target_pid) {
  if (check_accessibility_permission() != "granted") {
    return make_error("PERMISSION_REQUIRED", "macOS Accessibility permission is required for keystroke synthesis");
  }
  auto parsed = parse_accelerator(accelerator);
  if (!parsed) return parsed.error();

  const uint32_t kc = accelerator_key_to_mac_keycode(parsed.value().key);
  if (kc == 0xFFFFU) return make_error("BAD_REQUEST", "Unsupported macOS keycode");

  CGEventFlags flags = 0;
  if (parsed.value().ctrl) flags |= kCGEventFlagMaskControl;
  if (parsed.value().alt) flags |= kCGEventFlagMaskAlternate;
  if (parsed.value().shift) flags |= kCGEventFlagMaskShift;
  if (parsed.value().cmd) flags |= kCGEventFlagMaskCommand;

  CGEventRef down = CGEventCreateKeyboardEvent(nullptr, static_cast<CGKeyCode>(kc), true);
  CGEventRef up = CGEventCreateKeyboardEvent(nullptr, static_cast<CGKeyCode>(kc), false);
  if (!down || !up) {
    if (down) CFRelease(down);
    if (up) CFRelease(up);
    return make_error("INTERNAL", "CGEventCreateKeyboardEvent failed");
  }

  CGEventSetFlags(down, flags);
  CGEventSetFlags(up, flags);
  if (target_pid > 0) {
    CGEventPostToPid(static_cast<pid_t>(target_pid), down);
    CGEventPostToPid(static_cast<pid_t>(target_pid), up);
  } else {
    CGEventPost(kCGHIDEventTap, down);
    CGEventPost(kCGHIDEventTap, up);
  }
  CFRelease(down);
  CFRelease(up);
  return ok();
}

} // namespace tx::platform
