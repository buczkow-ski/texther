// spec: NATIVE_STACK §7 (Windows UI Automation text-field focus guard)
#pragma once

#include <atomic>
#include <memory>

namespace tx::platform {

class UiFocusGuard {
public:
  UiFocusGuard();
  ~UiFocusGuard();

  UiFocusGuard(const UiFocusGuard&) = delete;
  UiFocusGuard& operator=(const UiFocusGuard&) = delete;

  void set_active(bool premiere_foreground);
  [[nodiscard]] bool is_text_field_focused() const noexcept;

private:
  struct Impl;
  std::unique_ptr<Impl> impl_;
};

} // namespace tx::platform
