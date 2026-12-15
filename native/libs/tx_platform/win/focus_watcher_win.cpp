// spec: NATIVE_STACK §7, ARCHITECTURE §4.5 (Windows foreground app watcher & idle time)
#include "tx/platform/focus_watcher.hpp"

#include <atomic>
#include <filesystem>
#include <mutex>
#include <thread>

#include "tx/base/strings.hpp"
#include "tx/base/time.hpp"
#include "tx/platform/adobe_apps.hpp"

#ifdef _WIN32
#include <windows.h>
#endif

namespace tx::platform {

double query_idle_seconds() {
#ifdef _WIN32
  LASTINPUTINFO lii{};
  lii.cbSize = sizeof(lii);
  if (GetLastInputInfo(&lii)) {
    const DWORD now = GetTickCount();
    const DWORD diff = now - lii.dwTime;
    return static_cast<double>(diff) / 1000.0;
  }
#endif
  return 0.0;
}

FocusInfo query_current_focus() {
  FocusInfo info;
  info.since = tx::now_iso8601_utc();
  info.idle_sec = query_idle_seconds();
#ifdef _WIN32
  HWND fg = GetForegroundWindow();
  if (!fg) return info;
  DWORD pid = 0;
  GetWindowThreadProcessId(fg, &pid);
  info.pid = static_cast<uint32_t>(pid);

  wchar_t title[512]{};
  if (GetWindowTextW(fg, title, 512) > 0) {
    info.title = tx::from_wide(title);
  }

  HANDLE proc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
  if (proc) {
    wchar_t path_buf[MAX_PATH]{};
    DWORD sz = MAX_PATH;
    if (QueryFullProcessImageNameW(proc, 0, path_buf, &sz)) {
      const std::filesystem::path p(path_buf);
      info.process_name = tx::path_to_utf8(p.filename());
      info.app = identify_adobe_app_win(info.process_name);
    }
    CloseHandle(proc);
  }
#endif
  return info;
}

struct FocusWatcher::Impl {
  std::mutex mutex;
  FocusInfo current;
  std::atomic<bool> running{false};
  std::jthread thread;
};

FocusWatcher::FocusWatcher() : impl_(std::make_unique<Impl>()) {}
FocusWatcher::~FocusWatcher() { stop(); }

void FocusWatcher::start(std::function<void(const FocusInfo&)> on_change) {
  stop();
  impl_->running.store(true, std::memory_order_release);
  impl_->current = query_current_focus();
  impl_->thread = std::jthread([this, cb = std::move(on_change)]() {
    while (impl_->running.load(std::memory_order_acquire)) {
      auto next = query_current_focus();
      bool changed = false;
      {
        std::lock_guard<std::mutex> lock(impl_->mutex);
        if (next.pid != impl_->current.pid || next.app != impl_->current.app) {
          impl_->current = next;
          changed = true;
        } else {
          impl_->current.idle_sec = next.idle_sec;
        }
      }
      if (changed && cb) cb(next);
      std::this_thread::sleep_for(std::chrono::milliseconds(250));
    }
  });
}

void FocusWatcher::stop() {
  if (!impl_) return;
  impl_->running.store(false, std::memory_order_release);
  if (impl_->thread.joinable()) impl_->thread.join();
}

FocusInfo FocusWatcher::current() const {
  std::lock_guard<std::mutex> lock(impl_->mutex);
  FocusInfo copy = impl_->current;
  copy.idle_sec = query_idle_seconds();
  return copy;
}

} // namespace tx::platform
