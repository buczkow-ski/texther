// spec: NATIVE_STACK §7 (macOS Carbon RegisterEventHotKey)
#include "tx/platform/hotkeys.hpp"

#import <Carbon/Carbon.h>

#include <map>
#include <mutex>

#include "tx/platform/accelerator.hpp"
#include "tx/platform/adobe_apps.hpp"

namespace tx::platform {

struct HotkeyManager::Impl {
  std::mutex mutex;
  std::function<void(const std::string&)> on_trigger;
  std::vector<HotkeyBinding> bindings;
  std::map<uint32_t, std::string> id_by_hot_id;
  std::vector<EventHotKeyRef> refs;
  EventHandlerRef handler_ref = nullptr;
  std::string current_app = "other";

  static OSStatus carbon_callback(EventHandlerCallRef /*next*/, EventRef event, void* user_data) {
    auto* self = static_cast<Impl*>(user_data);
    EventHotKeyID hkid{};
    if (GetEventParameter(event, kEventParamDirectObject, typeEventHotKeyID, nullptr, sizeof(hkid), nullptr, &hkid) == noErr) {
      std::string bid;
      {
        std::lock_guard<std::mutex> lock(self->mutex);
        auto it = self->id_by_hot_id.find(hkid.id);
        if (it != self->id_by_hot_id.end()) bid = it->second;
      }
      if (!bid.empty() && self->on_trigger) self->on_trigger(bid);
    }
    return noErr;
  }

  void clear_refs_locked() {
    for (auto* ref : refs) {
      if (ref) UnregisterEventHotKey(ref);
    }
    refs.clear();
    id_by_hot_id.clear();
  }
};

HotkeyManager::HotkeyManager() : impl_(std::make_unique<Impl>()) {}
HotkeyManager::~HotkeyManager() { stop(); }

void HotkeyManager::start(std::function<void(const std::string&)> on_trigger) {
  stop();
  impl_->on_trigger = std::move(on_trigger);
  EventTypeSpec spec{kEventClassKeyboard, kEventHotKeyPressed};
  InstallEventHandler(GetApplicationEventTarget(), &Impl::carbon_callback, 1, &spec, impl_.get(), &impl_->handler_ref);
}

void HotkeyManager::stop() {
  if (!impl_) return;
  std::lock_guard<std::mutex> lock(impl_->mutex);
  impl_->clear_refs_locked();
  if (impl_->handler_ref) {
    RemoveEventHandler(impl_->handler_ref);
    impl_->handler_ref = nullptr;
  }
}

HotkeyRegistrationResult HotkeyManager::set_bindings(const std::vector<HotkeyBinding>& bindings) {
  HotkeyRegistrationResult res;
  std::lock_guard<std::mutex> lock(impl_->mutex);
  impl_->bindings = bindings;
  impl_->clear_refs_locked();

  uint32_t next_id = 1;
  for (const auto& b : bindings) {
    auto parsed = parse_accelerator(b.accelerator);
    if (!parsed) {
      res.failed.push_back({b.id, parsed.error().message});
      continue;
    }
    const uint32_t kc = accelerator_key_to_mac_keycode(parsed.value().key);
    if (kc == 0xFFFFU) {
      res.failed.push_back({b.id, "Unsupported macOS keycode"});
      continue;
    }
    const bool should_active =
        b.scope == "global" ||
        (b.scope == "premiere-foreground" && impl_->current_app == "premiere") ||
        (b.scope == "adobe-foreground" && is_adobe_app_id(impl_->current_app));
    if (!should_active) {
      res.registered.push_back(b.id);
      continue;
    }

    UInt32 mods = 0;
    if (parsed.value().ctrl) mods |= controlKey;
    if (parsed.value().alt) mods |= optionKey;
    if (parsed.value().shift) mods |= shiftKey;
    if (parsed.value().cmd) mods |= cmdKey;

    EventHotKeyID hkid{'TXHK', next_id};
    EventHotKeyRef ref = nullptr;
    if (RegisterEventHotKey(kc, mods, hkid, GetApplicationEventTarget(), 0, &ref) == noErr && ref) {
      impl_->refs.push_back(ref);
      impl_->id_by_hot_id[next_id++] = b.id;
      res.registered.push_back(b.id);
    } else {
      res.failed.push_back({b.id, "RegisterEventHotKey failed"});
    }
  }
  return res;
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
