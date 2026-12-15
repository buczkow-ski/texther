// spec: NATIVE_STACK §7 (macOS uses Carbon hotkey Ctrl+Cmd+V rather than LL keyboard hook)
#include "tx/platform/keyboard_hook.hpp"

namespace tx::platform {

struct KeyboardHook::Impl {
  bool enabled = false;
};

KeyboardHook::KeyboardHook() : impl_(std::make_unique<Impl>()) {}
KeyboardHook::~KeyboardHook() = default;

void KeyboardHook::set_callbacks(std::function<bool()>,
                                 std::function<bool()>,
                                 std::function<void(const std::string&)>) {}

bool KeyboardHook::configure(bool enabled, const std::string&) {
  impl_->enabled = enabled;
  return false;
}

void KeyboardHook::set_premiere_foreground(bool) {}
bool KeyboardHook::active() const noexcept { return false; }
void KeyboardHook::stop() { if (impl_) impl_->enabled = false; }

} // namespace tx::platform
