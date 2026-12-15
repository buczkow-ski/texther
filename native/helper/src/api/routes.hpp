// spec: ARCHITECTURE §4.4, NATIVE_STACK §8.3, §9.2
#pragma once

#include <atomic>
#include <condition_variable>
#include <cstdint>
#include <deque>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

#include "api/routes_mcp.hpp"
#include "api/types.hpp"
#include "app/events.hpp"
#include "app/scheduler.hpp"
#include "tx/net/router.hpp"
#include "tx/platform/focus_watcher.hpp"
#include "tx/platform/fonts.hpp"
#include "tx/platform/hotkeys.hpp"
#include "tx/platform/keyboard_hook.hpp"
#include "tx/stt/model_registry.hpp"

namespace tx::helper::api {

struct RouteContext {
  std::function<HealthInfo()> get_health;
  std::function<void()> request_shutdown;
  EventHub& events;
  JobScheduler& scheduler;
  tx::stt::ModelRegistry& models;
  tx::platform::HotkeyManager& hotkeys;
  tx::platform::KeyboardHook& keyboard_hook;
  tx::platform::FocusWatcher& focus;
  McpBroker& mcp_broker;
  std::filesystem::path exe_path;
  std::function<void()> wake_shutdown;
};

tx::net::Router build_router(RouteContext& ctx);

} // namespace tx::helper::api
