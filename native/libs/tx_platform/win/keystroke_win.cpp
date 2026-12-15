// spec: NATIVE_STACK §7, ARCHITECTURE §4.2, §4.4 (Windows SendInput scan codes)
#include "tx/platform/keystroke.hpp"

#include <vector>

#include "tx/platform/accelerator.hpp"

#ifdef _WIN32
#include <windows.h>
#endif

namespace tx::platform {

Result<void> send_keystroke(std::string_view accelerator, uint32_t /*target_pid*/) {
  auto parsed = parse_accelerator(accelerator);
  if (!parsed) return parsed.error();

#ifdef _WIN32
  const uint32_t vk = accelerator_key_to_win_vk(parsed.value().key);
  if (vk == 0) return make_error("BAD_REQUEST", "Unsupported key for SendInput");

  std::vector<INPUT> inputs;
  auto push_vk = [&](UINT v, bool key_up) {
    INPUT in{};
    in.type = INPUT_KEYBOARD;
    const UINT scan = MapVirtualKeyW(v, MAPVK_VK_TO_VSC);
    in.ki.wVk = static_cast<WORD>(v);
    in.ki.wScan = static_cast<WORD>(scan);
    in.ki.dwFlags = (scan ? KEYEVENTF_SCANCODE : 0) | (key_up ? KEYEVENTF_KEYUP : 0);
    inputs.push_back(in);
  };

  if (parsed.value().ctrl) push_vk(VK_CONTROL, false);
  if (parsed.value().alt) push_vk(VK_MENU, false);
  if (parsed.value().shift) push_vk(VK_SHIFT, false);
  if (parsed.value().cmd) push_vk(VK_LWIN, false);

  push_vk(vk, false);
  push_vk(vk, true);

  if (parsed.value().cmd) push_vk(VK_LWIN, true);
  if (parsed.value().shift) push_vk(VK_SHIFT, true);
  if (parsed.value().alt) push_vk(VK_MENU, true);
  if (parsed.value().ctrl) push_vk(VK_CONTROL, true);

  if (SendInput(static_cast<UINT>(inputs.size()), inputs.data(), sizeof(INPUT)) == 0) {
    return make_error("INTERNAL", "SendInput failed");
  }
  return ok();
#else
  return make_error("UNSUPPORTED", "Keystroke synthesis unavailable");
#endif
}

} // namespace tx::platform
