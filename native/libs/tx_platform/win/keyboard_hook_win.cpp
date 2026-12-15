// spec: NATIVE_STACK §7, FEATURES §10.2 (Windows WH_KEYBOARD_LL Smart Paste hook)
#include "tx/platform/keyboard_hook.hpp"

#include <atomic>
#include <condition_variable>
#include <mutex>
#include <thread>

#include "tx/platform/accelerator.hpp"
#include "tx/platform/smart_paste_policy.hpp"

#ifdef _WIN32
#include <windows.h>
#endif

namespace tx::platform {

namespace {
#ifdef _WIN32
constexpr UINT kWmDispatchPaste = WM_APP + 2;
constexpr wchar_t kHookWndClass[] = L"TextherKeyboardHookMessageWindow";

std::mutex g_hook_mutex;
std::function<bool()> g_has_img;
std::function<bool()> g_is_text;
std::function<void(const std::string&)> g_on_paste;
std::string g_accel = "Ctrl+V";

std::atomic<bool> g_premiere_fg{false};
std::atomic<bool> g_enabled{false};
std::atomic<bool> g_clipboard_has_image{false};
std::atomic<uint32_t> g_target_vk{'V'};
std::atomic<bool> g_target_ctrl{true};
std::atomic<bool> g_target_shift{false};
std::atomic<bool> g_target_alt{false};
std::atomic<bool> g_target_cmd{false};
std::atomic<HWND> g_hook_hwnd{nullptr};

void refresh_clipboard_image_flag() {
  std::function<bool()> fn;
  {
    std::lock_guard<std::mutex> lock(g_hook_mutex);
    fn = g_has_img;
  }
  if (fn) {
    g_clipboard_has_image.store(fn(), std::memory_order_release);
  } else {
    const UINT png_fmt = RegisterClipboardFormatW(L"PNG");
    const bool has = IsClipboardFormatAvailable(png_fmt) ||
                     IsClipboardFormatAvailable(CF_DIBV5) ||
                     IsClipboardFormatAvailable(CF_DIB);
    g_clipboard_has_image.store(has, std::memory_order_release);
  }
}

// WH_KEYBOARD_LL callback: NEVER calls OpenClipboard or broadcasts over WS here!
LRESULT CALLBACK ll_keyboard_proc(int nCode, WPARAM wParam, LPARAM lParam) {
  if (nCode == HC_ACTION && (wParam == WM_KEYDOWN || wParam == WM_SYSKEYDOWN)) {
    const auto* kb = reinterpret_cast<const KBDLLHOOKSTRUCT*>(lParam);
    if (kb && g_enabled.load(std::memory_order_acquire) &&
        g_premiere_fg.load(std::memory_order_acquire) &&
        g_clipboard_has_image.load(std::memory_order_acquire)) {
      const uint32_t target_vk = g_target_vk.load(std::memory_order_acquire);
      if (target_vk != 0 && kb->vkCode == target_vk) {
        const bool ctrl = (GetAsyncKeyState(VK_CONTROL) & 0x8000) != 0;
        const bool shift = (GetAsyncKeyState(VK_SHIFT) & 0x8000) != 0;
        const bool alt = (GetAsyncKeyState(VK_MENU) & 0x8000) != 0;
        const bool cmd = ((GetAsyncKeyState(VK_LWIN) & 0x8000) != 0) ||
                         ((GetAsyncKeyState(VK_RWIN) & 0x8000) != 0);
        if (ctrl == g_target_ctrl.load(std::memory_order_acquire) &&
            shift == g_target_shift.load(std::memory_order_acquire) &&
            alt == g_target_alt.load(std::memory_order_acquire) &&
            cmd == g_target_cmd.load(std::memory_order_acquire)) {
          std::function<bool()> is_text_fn;
          std::string configured_acc;
          {
            std::lock_guard<std::mutex> lock(g_hook_mutex);
            is_text_fn = g_is_text;
            configured_acc = g_accel;
          }
          SmartPasteInput in;
          in.feature_enabled = true;
          in.premiere_foreground = true;
          in.clipboard_has_image = true;
          in.text_field_focused = is_text_fn ? is_text_fn() : false;
          in.configured_accelerator = configured_acc;
          in.pressed_accelerator = configured_acc;
          const auto decision = evaluate_smart_paste(in);
          if (decision.intercept) {
            if (HWND wnd = g_hook_hwnd.load(std::memory_order_acquire)) {
              PostMessageW(wnd, kWmDispatchPaste, 0, 0);
            }
            return 1; // swallow keystroke so Premiere doesn't double-paste
          }
        }
      }
    }
  }
  return CallNextHookEx(nullptr, nCode, wParam, lParam);
}

LRESULT CALLBACK hook_wnd_proc(HWND wnd, UINT msg, WPARAM wp, LPARAM lp) {
  if (msg == WM_CLIPBOARDUPDATE) {
    refresh_clipboard_image_flag();
    return 0;
  }
  if (msg == kWmDispatchPaste) {
    std::function<void(const std::string&)> on_paste;
    std::string acc;
    {
      std::lock_guard<std::mutex> lock(g_hook_mutex);
      on_paste = g_on_paste;
      acc = g_accel;
    }
    if (on_paste) on_paste(acc);
    return 0;
  }
  if (msg == WM_CLOSE) {
    RemoveClipboardFormatListener(wnd);
    DestroyWindow(wnd);
    return 0;
  }
  if (msg == WM_DESTROY) {
    PostQuitMessage(0);
    return 0;
  }
  return DefWindowProcW(wnd, msg, wp, lp);
}
#endif
} // namespace

struct KeyboardHook::Impl {
  std::atomic<bool> active{false};
  std::mutex ready_mutex;
  std::condition_variable ready_cv;
  bool ready = false;
  std::jthread thread;
#ifdef _WIN32
  HWND hwnd = nullptr;
  DWORD thread_id = 0;
#endif
};

KeyboardHook::KeyboardHook() : impl_(std::make_unique<Impl>()) {}
KeyboardHook::~KeyboardHook() { stop(); }

void KeyboardHook::set_callbacks(std::function<bool()> has_clipboard_image,
                                 std::function<bool()> is_text_field_focused,
                                 std::function<void(const std::string&)> on_paste_intercepted) {
#ifdef _WIN32
  std::lock_guard<std::mutex> lock(g_hook_mutex);
  g_has_img = std::move(has_clipboard_image);
  g_is_text = std::move(is_text_field_focused);
  g_on_paste = std::move(on_paste_intercepted);
#else
  (void)has_clipboard_image;
  (void)is_text_field_focused;
  (void)on_paste_intercepted;
#endif
}

bool KeyboardHook::configure(bool enabled, const std::string& accelerator) {
#ifdef _WIN32
  auto parsed = parse_accelerator(accelerator);
  {
    std::lock_guard<std::mutex> lock(g_hook_mutex);
    g_accel = accelerator;
  }
  if (parsed) {
    g_target_vk.store(accelerator_key_to_win_vk(parsed.value().key), std::memory_order_release);
    g_target_ctrl.store(parsed.value().ctrl, std::memory_order_release);
    g_target_shift.store(parsed.value().shift, std::memory_order_release);
    g_target_alt.store(parsed.value().alt, std::memory_order_release);
    g_target_cmd.store(parsed.value().cmd, std::memory_order_release);
  } else {
    g_target_vk.store(0, std::memory_order_release);
  }
  g_enabled.store(enabled, std::memory_order_release);

  if (enabled && g_premiere_fg.load(std::memory_order_acquire) && !impl_->active.load(std::memory_order_acquire)) {
    {
      std::lock_guard<std::mutex> lk(impl_->ready_mutex);
      impl_->ready = false;
    }
    impl_->active.store(true, std::memory_order_release);
    impl_->thread = std::jthread([this]() {
      static std::once_flag reg_once;
      std::call_once(reg_once, []() {
        WNDCLASSEXW wc{};
        wc.cbSize = sizeof(wc);
        wc.lpfnWndProc = hook_wnd_proc;
        wc.hInstance = GetModuleHandleW(nullptr);
        wc.lpszClassName = kHookWndClass;
        RegisterClassExW(&wc);
      });

      MSG dummy{};
      PeekMessageW(&dummy, nullptr, WM_USER, WM_USER, PM_NOREMOVE);

      HWND wnd = CreateWindowExW(0, kHookWndClass, L"TextherKeyboardHook", 0, 0, 0, 0, 0,
                                 HWND_MESSAGE, nullptr, GetModuleHandleW(nullptr), nullptr);
      if (wnd) {
        AddClipboardFormatListener(wnd);
      }
      refresh_clipboard_image_flag();
      HHOOK h = SetWindowsHookExW(WH_KEYBOARD_LL, ll_keyboard_proc, GetModuleHandleW(nullptr), 0);

      {
        std::lock_guard<std::mutex> lk(impl_->ready_mutex);
        impl_->hwnd = wnd;
        impl_->thread_id = GetCurrentThreadId();
        g_hook_hwnd.store(wnd, std::memory_order_release);
        if (!h) impl_->active.store(false, std::memory_order_release);
        impl_->ready = true;
      }
      impl_->ready_cv.notify_all();

      if (h && wnd) {
        MSG msg{};
        while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
          TranslateMessage(&msg);
          DispatchMessageW(&msg);
        }
      } else if (wnd) {
        RemoveClipboardFormatListener(wnd);
        DestroyWindow(wnd);
      }
      if (h) UnhookWindowsHookEx(h);

      {
        std::lock_guard<std::mutex> lk(impl_->ready_mutex);
        if (g_hook_hwnd.load(std::memory_order_acquire) == impl_->hwnd) {
          g_hook_hwnd.store(nullptr, std::memory_order_release);
        }
        impl_->hwnd = nullptr;
        impl_->thread_id = 0;
        impl_->active.store(false, std::memory_order_release);
      }
    });

    std::unique_lock<std::mutex> lk(impl_->ready_mutex);
    impl_->ready_cv.wait(lk, [&]() { return impl_->ready; });
  } else if (!enabled) {
    stop();
  }
  return impl_->active.load(std::memory_order_acquire);
#else
  (void)enabled;
  (void)accelerator;
  return false;
#endif
}

void KeyboardHook::set_premiere_foreground(bool is_fg) {
#ifdef _WIN32
  g_premiere_fg.store(is_fg, std::memory_order_release);
  if (!is_fg) {
    stop();
  } else if (g_enabled.load(std::memory_order_acquire)) {
    std::string acc;
    {
      std::lock_guard<std::mutex> lock(g_hook_mutex);
      acc = g_accel;
    }
    configure(true, acc);
  }
#else
  (void)is_fg;
#endif
}

bool KeyboardHook::active() const noexcept {
  return impl_ && impl_->active.load(std::memory_order_acquire);
}

void KeyboardHook::stop() {
  if (!impl_) return;
  impl_->active.store(false, std::memory_order_release);
#ifdef _WIN32
  HWND wnd = nullptr;
  DWORD tid = 0;
  {
    std::lock_guard<std::mutex> lk(impl_->ready_mutex);
    wnd = impl_->hwnd;
    tid = impl_->thread_id;
  }
  if (wnd) {
    PostMessageW(wnd, WM_CLOSE, 0, 0);
  } else if (tid != 0) {
    PostThreadMessageW(tid, WM_QUIT, 0, 0);
  }
#endif
  if (impl_->thread.joinable()) impl_->thread.join();
}

} // namespace tx::platform
