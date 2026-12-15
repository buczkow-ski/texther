// spec: NATIVE_STACK §7 (Windows RegisterHotKey on dedicated HWND_MESSAGE thread)
#include "tx/platform/hotkeys.hpp"

#include <atomic>
#include <condition_variable>
#include <map>
#include <mutex>
#include <thread>

#include "tx/platform/accelerator.hpp"
#include "tx/platform/adobe_apps.hpp"

#ifdef _WIN32
#include <windows.h>
#endif

namespace tx::platform {

namespace {
#ifdef _WIN32
constexpr UINT kWmRebindHotkeys = WM_APP + 1;
constexpr wchar_t kHotkeyWndClass[] = L"TextherHotkeyMessageWindow";

struct RebindPayload {
  const std::vector<HotkeyBinding>* bindings = nullptr;
  std::string current_app;
  HotkeyRegistrationResult result;
};
#endif
} // namespace

struct HotkeyManager::Impl {
  std::mutex mutex;
  std::mutex ready_mutex;
  std::condition_variable ready_cv;
  bool ready = false;
  std::function<void(const std::string&)> on_trigger;
  std::vector<HotkeyBinding> bindings;
  std::map<int, std::string> id_by_atom;
  std::string current_app = "other";
  std::atomic<bool> running{false};
#ifdef _WIN32
  HWND hwnd = nullptr;
  DWORD thread_id = 0;

  void apply_bindings_on_hwnd_thread(HWND wnd, RebindPayload& payload) {
    for (const auto& [atom, _] : id_by_atom) {
      UnregisterHotKey(wnd, atom);
    }
    id_by_atom.clear();

    int next_id = 1;
    for (const auto& b : *payload.bindings) {
      auto parsed = parse_accelerator(b.accelerator);
      if (!parsed) {
        payload.result.failed.push_back({b.id, parsed.error().message});
        continue;
      }
      const uint32_t vk = accelerator_key_to_win_vk(parsed.value().key);
      if (vk == 0) {
        payload.result.failed.push_back({b.id, "Unsupported virtual key"});
        continue;
      }
      UINT mods = MOD_NOREPEAT;
      if (parsed.value().ctrl) mods |= MOD_CONTROL;
      if (parsed.value().alt) mods |= MOD_ALT;
      if (parsed.value().shift) mods |= MOD_SHIFT;
      if (parsed.value().cmd) mods |= MOD_WIN;

      const bool should_active =
          b.scope == "global" ||
          (b.scope == "premiere-foreground" && payload.current_app == "premiere") ||
          (b.scope == "adobe-foreground" && is_adobe_app_id(payload.current_app));

      if (!should_active) {
        payload.result.registered.push_back(b.id);
        continue;
      }
      if (RegisterHotKey(wnd, next_id, mods, vk)) {
        id_by_atom[next_id++] = b.id;
        payload.result.registered.push_back(b.id);
      } else {
        payload.result.failed.push_back({b.id, "RegisterHotKey failed (in use)"});
      }
    }
  }

  static LRESULT CALLBACK wnd_proc(HWND wnd, UINT msg, WPARAM wp, LPARAM lp) {
    if (msg == WM_NCCREATE) {
      auto* cs = reinterpret_cast<CREATESTRUCTW*>(lp);
      SetWindowLongPtrW(wnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(cs->lpCreateParams));
      return TRUE;
    }
    auto* self = reinterpret_cast<Impl*>(GetWindowLongPtrW(wnd, GWLP_USERDATA));
    if (!self) return DefWindowProcW(wnd, msg, wp, lp);

    if (msg == kWmRebindHotkeys && lp != 0) {
      auto* payload = reinterpret_cast<RebindPayload*>(lp);
      self->apply_bindings_on_hwnd_thread(wnd, *payload);
      return 0;
    }
    if (msg == WM_HOTKEY) {
      std::string triggered;
      auto it = self->id_by_atom.find(static_cast<int>(wp));
      if (it != self->id_by_atom.end()) triggered = it->second;
      std::function<void(const std::string&)> cb;
      {
        std::lock_guard<std::mutex> lock(self->mutex);
        cb = self->on_trigger;
      }
      if (!triggered.empty() && cb) cb(triggered);
      return 0;
    }
    if (msg == WM_CLOSE) {
      for (const auto& [atom, _] : self->id_by_atom) {
        UnregisterHotKey(wnd, atom);
      }
      self->id_by_atom.clear();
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
  std::jthread thread;
};

HotkeyManager::HotkeyManager() : impl_(std::make_unique<Impl>()) {}
HotkeyManager::~HotkeyManager() { stop(); }

void HotkeyManager::start(std::function<void(const std::string&)> on_trigger) {
  stop();
  {
    std::lock_guard<std::mutex> lock(impl_->mutex);
    impl_->on_trigger = std::move(on_trigger);
  }
  {
    std::lock_guard<std::mutex> lk(impl_->ready_mutex);
    impl_->ready = false;
  }
  impl_->running.store(true, std::memory_order_release);
#ifdef _WIN32
  impl_->thread = std::jthread([this]() {
    static std::once_flag reg_once;
    std::call_once(reg_once, []() {
      WNDCLASSEXW wc{};
      wc.cbSize = sizeof(wc);
      wc.lpfnWndProc = &Impl::wnd_proc;
      wc.hInstance = GetModuleHandleW(nullptr);
      wc.lpszClassName = kHotkeyWndClass;
      RegisterClassExW(&wc);
    });

    MSG dummy{};
    PeekMessageW(&dummy, nullptr, WM_USER, WM_USER, PM_NOREMOVE);

    HWND created = CreateWindowExW(0, kHotkeyWndClass, L"TextherHotkeys", 0, 0, 0, 0, 0,
                                   HWND_MESSAGE, nullptr, GetModuleHandleW(nullptr), impl_.get());
    {
      std::lock_guard<std::mutex> lk(impl_->ready_mutex);
      impl_->thread_id = GetCurrentThreadId();
      impl_->hwnd = created;
      impl_->ready = true;
    }
    impl_->ready_cv.notify_all();

    if (!created) return;

    MSG msg{};
    while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
      TranslateMessage(&msg);
      DispatchMessageW(&msg);
    }

    {
      std::lock_guard<std::mutex> lk(impl_->ready_mutex);
      impl_->hwnd = nullptr;
      impl_->thread_id = 0;
    }
  });

  std::unique_lock<std::mutex> lk(impl_->ready_mutex);
  impl_->ready_cv.wait(lk, [&]() { return impl_->ready; });
#endif
}

void HotkeyManager::stop() {
  if (!impl_) return;
  impl_->running.store(false, std::memory_order_release);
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

HotkeyRegistrationResult HotkeyManager::set_bindings(const std::vector<HotkeyBinding>& bindings) {
  HotkeyRegistrationResult res;
  std::string app_copy;
  {
    std::lock_guard<std::mutex> lock(impl_->mutex);
    impl_->bindings = bindings;
    app_copy = impl_->current_app;
  }
#ifdef _WIN32
  HWND wnd = nullptr;
  {
    std::lock_guard<std::mutex> lk(impl_->ready_mutex);
    wnd = impl_->hwnd;
  }
  if (!wnd) {
    for (const auto& b : bindings) {
      res.failed.push_back({b.id, "Hotkey window not initialized"});
    }
    return res;
  }
  RebindPayload payload;
  payload.bindings = &bindings;
  payload.current_app = std::move(app_copy);
  SendMessageW(wnd, kWmRebindHotkeys, 0, reinterpret_cast<LPARAM>(&payload));
  return payload.result;
#else
  for (const auto& b : bindings) res.registered.push_back(b.id);
  return res;
#endif
}

void HotkeyManager::update_foreground_app(const std::string& adobe_app_id) {
  std::vector<HotkeyBinding> copy;
  {
    std::lock_guard<std::mutex> lock(impl_->mutex);
    if (impl_->current_app == adobe_app_id) return;
    impl_->current_app = adobe_app_id;
    copy = impl_->bindings;
  }
  if (!copy.empty()) (void)set_bindings(copy);
}

} // namespace tx::platform
