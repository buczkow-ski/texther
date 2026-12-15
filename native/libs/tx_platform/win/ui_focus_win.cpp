// spec: NATIVE_STACK §7 (Windows UI Automation text-field focus guard, refreshed every 100 ms)
#include "tx/platform/ui_focus.hpp"

#include <atomic>
#include <thread>

#ifdef _WIN32
#include <windows.h>
#include <objbase.h>
#include <ole2.h>
#include <uiautomation.h>
#endif

namespace tx::platform {

struct UiFocusGuard::Impl {
  std::atomic<bool> active{false};
  std::atomic<bool> text_focused{false};
  std::atomic<bool> stopping{false};
  std::jthread thread;
};

UiFocusGuard::UiFocusGuard() : impl_(std::make_unique<Impl>()) {
  impl_->thread = std::jthread([this]() {
#ifdef _WIN32
    const HRESULT co_hr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    IUIAutomation* uia = nullptr;
    CoCreateInstance(CLSID_CUIAutomation, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&uia));

    while (!impl_->stopping.load(std::memory_order_acquire)) {
      if (uia && impl_->active.load(std::memory_order_acquire)) {
        IUIAutomationElement* el = nullptr;
        bool is_text = false;
        if (SUCCEEDED(uia->GetFocusedElement(&el)) && el) {
          CONTROLTYPEID ctype = 0;
          if (SUCCEEDED(el->get_CurrentControlType(&ctype))) {
            is_text = (ctype == UIA_EditControlTypeId || ctype == UIA_DocumentControlTypeId);
          }
          el->Release();
        }
        impl_->text_focused.store(is_text, std::memory_order_release);
      } else {
        impl_->text_focused.store(false, std::memory_order_release);
      }
      std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }

    if (uia) uia->Release();
    if (co_hr == S_OK || co_hr == S_FALSE) CoUninitialize();
#endif
  });
}

UiFocusGuard::~UiFocusGuard() {
  if (impl_) {
    impl_->stopping.store(true, std::memory_order_release);
    if (impl_->thread.joinable()) impl_->thread.join();
  }
}

void UiFocusGuard::set_active(bool premiere_foreground) {
  impl_->active.store(premiere_foreground, std::memory_order_release);
}

bool UiFocusGuard::is_text_field_focused() const noexcept {
  return impl_ && impl_->text_focused.load(std::memory_order_acquire);
}

} // namespace tx::platform
