// spec: NATIVE_STACK §7, FEATURES §10.2 (Windows WH_KEYBOARD_LL Smart Paste hook)
#pragma once

#include <functional>
#include <memory>
#include <string>

namespace tx::platform {

class KeyboardHook {
public:
  KeyboardHook();
  ~KeyboardHook();

  KeyboardHook(const KeyboardHook&) = delete;
  KeyboardHook& operator=(const KeyboardHook&) = delete;

  void set_callbacks(std::function<bool()> has_clipboard_image,
                     std::function<bool()> is_text_field_focused,
                     std::function<void(const std::string& accelerator)> on_paste_intercepted);

  bool configure(bool enabled, const std::string& accelerator);
  void set_premiere_foreground(bool is_fg);
  [[nodiscard]] bool active() const noexcept;
  void stop();

private:
  struct Impl;
  std::unique_ptr<Impl> impl_;
};

} // namespace tx::platform
