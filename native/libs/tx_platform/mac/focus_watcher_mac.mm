// spec: NATIVE_STACK §7, ARCHITECTURE §4.5 (macOS NSWorkspace + CGEventSource idle time)
#include "tx/platform/focus_watcher.hpp"

#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>

#include <atomic>
#include <mutex>
#include <thread>

#include "tx/base/time.hpp"
#include "tx/platform/adobe_apps.hpp"

namespace tx::platform {

double query_idle_seconds() {
  return CGEventSourceSecondsSinceLastEventType(kCGEventSourceStateCombinedSessionState, kCGAnyInputEventType);
}

FocusInfo query_current_focus() {
  FocusInfo info;
  info.since = tx::now_iso8601_utc();
  info.idle_sec = query_idle_seconds();
  @autoreleasepool {
    NSRunningApplication* app = [[NSWorkspace sharedWorkspace] frontmostApplication];
    if (app) {
      info.pid = static_cast<uint32_t>(app.processIdentifier);
      if (app.localizedName) info.process_name = app.localizedName.UTF8String;
      if (app.bundleIdentifier) info.app = identify_adobe_app_mac(app.bundleIdentifier.UTF8String);
    }
  }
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
