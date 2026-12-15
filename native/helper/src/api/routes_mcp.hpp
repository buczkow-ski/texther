// spec: MCP_INTEGRATION §3.2, NATIVE_STACK §9.5, PLAN Phase 20 (Daemon MCP call broker)
#pragma once

#include <condition_variable>
#include <cstdint>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <string>

#include "app/events.hpp"
#include "tx/base/json.hpp"
#include "tx/net/router.hpp"

namespace tx::helper::api {

class McpBroker {
public:
  explicit McpBroker(EventHub& events);

  void mount_routes(tx::net::Router& router);
  // S6: Wake and cancel all blocked MCP call waiters immediately during graceful daemon shutdown
  void cancel_all_pending();

  // Exposed directly for unit testing in tx_test_mcp
  tx::net::HttpResponse handle_put_registry(const tx::net::HttpRequest& req);
  tx::net::HttpResponse handle_get_registry(const tx::net::HttpRequest& req);
  tx::net::HttpResponse handle_post_call(const tx::net::HttpRequest& req);
  tx::net::HttpResponse handle_post_response(const tx::net::HttpRequest& req);
  tx::net::HttpResponse handle_post_progress(const tx::net::HttpRequest& req);
  tx::net::HttpResponse handle_post_cancel(const tx::net::HttpRequest& req);
  tx::net::HttpResponse handle_get_resource(const tx::net::HttpRequest& req);

private:
  struct PendingCall {
    std::string relay_id;
    std::mutex mutex;
    std::condition_variable cv;
    bool completed = false;
    bool cancelled = false;
    tx::json::Value response_payload;
  };

  EventHub& events_;
  mutable std::mutex mutex_;
  std::optional<tx::json::Value> registry_;
  int64_t registry_version_ = 0;
  int64_t last_registry_ms_ = 0;
  std::map<std::string, std::shared_ptr<PendingCall>> pending_;
};

} // namespace tx::helper::api
