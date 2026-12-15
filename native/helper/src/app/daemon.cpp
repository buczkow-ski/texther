// spec: NATIVE_STACK §9.1-§9.4, ARCHITECTURE §4.1-§4.2
#include "app/daemon.hpp"

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <csignal>
#include <iostream>
#include <mutex>

#ifdef _WIN32
#include <windows.h>
#endif

#include "api/auth.hpp"
#include "api/routes.hpp"
#include "api/routes_mcp.hpp"
#include "api/types.hpp"
#include "app/events.hpp"
#include "app/scheduler.hpp"
#include "tx/base/crypto.hpp"
#include "tx/base/fs.hpp"
#include "tx/base/json.hpp"
#include "tx/base/log.hpp"
#include "tx/base/strings.hpp"
#include "tx/base/time.hpp"
#include "tx/net/http_server.hpp"
#include "tx/platform/clipboard.hpp"
#include "tx/platform/focus_watcher.hpp"
#include "tx/platform/hotkeys.hpp"
#include "tx/platform/keyboard_hook.hpp"
#include "tx/platform/paths.hpp"
#include "tx/platform/process.hpp"
#include "tx/platform/ui_focus.hpp"
#include "tx/stt/model_registry.hpp"
#include "tx/stt/whisper_engine.hpp"

namespace tx::helper {

namespace {

std::atomic<bool> g_shutdown_requested{false};
std::mutex g_shutdown_mutex;
std::condition_variable g_shutdown_cv;

void signal_shutdown() {
  g_shutdown_requested.store(true, std::memory_order_release);
  g_shutdown_cv.notify_all();
}

// Strictly async-signal-safe handler: only writes to lock-free atomic flag.
void signal_handler(int) {
  g_shutdown_requested.store(true, std::memory_order_release);
}

#ifdef _WIN32
BOOL WINAPI console_ctrl_handler(DWORD ctrl_type) {
  switch (ctrl_type) {
    case CTRL_C_EVENT:
    case CTRL_BREAK_EVENT:
    case CTRL_CLOSE_EVENT:
    case CTRL_LOGOFF_EVENT:
    case CTRL_SHUTDOWN_EVENT:
      signal_shutdown();
      return TRUE;
    default:
      return FALSE;
  }
}
#endif

std::string platform_tag() {
#if defined(_WIN32)
  return "win-x64";
#elif defined(__APPLE__) && defined(__aarch64__)
  return "macos-arm64";
#elif defined(__APPLE__)
  return "macos-x64";
#else
  return "linux-x64";
#endif
}

std::string helper_version() {
#ifdef TEXTHER_VERSION
  return TEXTHER_VERSION;
#else
  return "0.1.0";
#endif
}

} // namespace

int run_daemon(const DaemonOptions& opts) {
  g_shutdown_requested.store(false, std::memory_order_release);
  std::signal(SIGINT, signal_handler);
  std::signal(SIGTERM, signal_handler);
#ifdef _WIN32
  SetConsoleCtrlHandler(console_ctrl_handler, TRUE);
#endif

  const auto paths = tx::platform::resolve_app_paths(opts.data_dir);
  (void)tx::fs::ensure_dir(paths.data_dir);
  (void)tx::fs::ensure_dir(paths.run_dir, true);
  (void)tx::fs::ensure_dir(paths.logs_dir);

  tx::log::Config lcfg;
  lcfg.level = tx::log::parse_level(opts.log_level);
  lcfg.logs_dir = paths.logs_dir;
  lcfg.file_prefix = "helper";
  lcfg.log_to_stderr = false;
  tx::log::init(lcfg);

  // Single-instance lock (ARCHITECTURE §4.1)
  tx::platform::SingleInstanceLock instance_lock;
  auto lock_res = instance_lock.try_acquire(paths.run_dir / "helper.lock");
  if (!lock_res) {
    tx::log::error("Single-instance lock error: " + lock_res.error().message);
    return 1;
  }
  if (!lock_res.value()) {
    tx::log::info("Another TextherHelper instance is already running");
    return 3;
  }

  // Load dynamic ggml backends once before creating any whisper context
  tx::stt::init_backends(tx::platform::executable_dir());

  auto tok_res = tx::crypto::random_hex(32);
  if (!tok_res) {
    tx::log::error("Failed to generate session token");
    return 1;
  }
  const std::string token = tok_res.value();
  const std::string started_at = tx::now_iso8601_utc();

  EventHub events;
  JobScheduler scheduler(events, tx::platform::physical_core_count());
  tx::stt::ModelRegistry models(paths.models_dir, paths.bundled_models_dir);
  tx::platform::HotkeyManager hotkeys;
  tx::platform::KeyboardHook keyboard_hook;
  tx::platform::FocusWatcher focus;
  tx::platform::UiFocusGuard ui_focus;
  api::McpBroker mcp_broker(events);

  auto make_health = [&]() -> api::HealthInfo {
    api::HealthInfo h;
    h.version = helper_version();
    h.pid = tx::platform::current_pid();
    h.started_at = started_at;
    h.platform = platform_tag();
#ifdef TX_GPU_VULKAN
    h.vulkan = true;
#endif
#ifdef TX_GPU_METAL
    h.metal = true;
#endif
#ifdef __APPLE__
    h.accelerate = true;
#endif
    h.gpus = tx::stt::enumerate_gpus();
    h.whisper_version = tx::stt::whisper_version_string();
    h.resident = opts.resident;
    return h;
  };

  events.set_hello_provider([&]() { return api::to_json(make_health()); });

  hotkeys.start([&events](const std::string& id) {
    tx::json::Value ev = tx::json::Value::object();
    ev["type"] = "hotkey";
    ev["id"] = id;
    events.broadcast(ev);
  });

  keyboard_hook.set_callbacks(
      []() { return tx::platform::query_clipboard_state().has_image; },
      [&ui_focus]() { return ui_focus.is_text_field_focused(); },
      [&events](const std::string& acc) {
        tx::json::Value ev = tx::json::Value::object();
        ev["type"] = "paste.request";
        ev["accelerator"] = acc;
        events.broadcast(ev);
      });

  focus.start([&](const tx::platform::FocusInfo& f) {
    const bool is_pr = (f.app == "premiere");
    hotkeys.update_foreground_app(f.app);
    keyboard_hook.set_premiere_foreground(is_pr);
    ui_focus.set_active(is_pr);

    tx::json::Value fo = tx::json::Value::object();
    fo["app"] = f.app;
    fo["processName"] = f.process_name;
    fo["pid"] = static_cast<int64_t>(f.pid);
    if (f.title) fo["title"] = *f.title;
    fo["since"] = f.since;
    fo["idleSec"] = f.idle_sec;

    tx::json::Value ev = tx::json::Value::object();
    ev["type"] = "focus.changed";
    ev["focus"] = std::move(fo);
    events.broadcast(ev);
  });

  api::RouteContext rctx{
      make_health,
      signal_shutdown,
      events,
      scheduler,
      models,
      hotkeys,
      keyboard_hook,
      focus,
      mcp_broker,
      tx::platform::executable_path(),
  };

  tx::net::HttpServer server;
  server.set_guard([token](const tx::net::HttpRequest& req, uint16_t port) {
    return api::enforce_request_security(req, port, token);
  });
  server.set_router(api::build_router(rctx));
  server.set_ws_handler("/v1/events", [&events](tx::net::Socket&& sock, const tx::net::HttpRequest& req) {
    events.accept_ws(std::move(sock), req);
  });

  auto port_res = server.start(opts.port);
  if (!port_res) {
    tx::log::error("Failed to start HTTP server: " + port_res.error().message);
    return 1;
  }
  const uint16_t bound_port = port_res.value();

  // Write owner-only session.json atomically after successful bind (NATIVE_STACK §9.2)
  const auto session_file = paths.run_dir / "session.json";
  tx::json::Value sess = tx::json::Value::object();
  sess["port"] = static_cast<int>(bound_port);
  sess["token"] = token;
  sess["pid"] = static_cast<int64_t>(tx::platform::current_pid());
  sess["protocol"] = 1;
  sess["startedAt"] = started_at;
  if (auto w = tx::fs::write_text_atomic(session_file, tx::json::stringify(sess, 2), true); !w) {
    tx::log::error("Failed writing session.json: " + w.error().message);
    server.stop();
    return 1;
  }

  // Watch parent PID unless --resident (ARCHITECTURE §4.1)
  tx::platform::ParentWatcher parent_watcher;
  if (!opts.resident && opts.parent_pid > 0) {
    parent_watcher.start(opts.parent_pid, []() {
      tx::log::info("Parent process exited; shutting down TextherHelper");
      signal_shutdown();
    });
  }

  // Emit single TEXTHER_READY line on stdout for launcher handshake (ARCHITECTURE §4.1)
  tx::json::Value ready = tx::json::Value::object();
  ready["port"] = static_cast<int>(bound_port);
  std::cout << "TEXTHER_READY " << tx::json::stringify(ready) << "\n" << std::flush;
  tx::log::info("TextherHelper listening on 127.0.0.1:" + std::to_string(bound_port));

  {
    std::unique_lock<std::mutex> lock(g_shutdown_mutex);
    while (!g_shutdown_requested.load(std::memory_order_acquire)) {
      g_shutdown_cv.wait_for(lock, std::chrono::milliseconds(100),
                             []() { return g_shutdown_requested.load(std::memory_order_acquire); });
    }
  }

  tx::log::info("TextherHelper shutting down");
  parent_watcher.stop();
  focus.stop();
  keyboard_hook.stop();
  hotkeys.stop();
  scheduler.shutdown();
  mcp_broker.cancel_all_pending();
  if (rctx.wake_shutdown) rctx.wake_shutdown();
  events.stop_all();
  server.stop();
#ifdef _WIN32
  SetConsoleCtrlHandler(console_ctrl_handler, FALSE);
#endif

  std::error_code ec;
  std::filesystem::remove(session_file, ec);
  return 0;
}

} // namespace tx::helper
