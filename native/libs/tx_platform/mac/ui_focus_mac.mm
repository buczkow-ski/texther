// spec: NATIVE_STACK §7 (ui_focus is n/a on macOS)
#include "tx/platform/ui_focus.hpp"

namespace tx::platform {

struct UiFocusGuard::Impl {};

UiFocusGuard::UiFocusGuard() : impl_(std::make_unique<Impl>()) {}
UiFocusGuard::~UiFocusGuard() = default;
void UiFocusGuard::set_active(bool) {}
bool UiFocusGuard::is_text_field_focused() const noexcept { return false; }

} // namespace tx::platform
