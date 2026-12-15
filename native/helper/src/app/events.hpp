// spec: NATIVE_STACK §9.2, §9.5, ARCHITECTURE §4.5, MCP_INTEGRATION §3.2
#pragma once

#include <atomic>
#include <cstdint>
#include <deque>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

#include "tx/base/json.hpp"
#include "tx/net/http_parser.hpp"
#include "tx/net/socket.hpp"

namespace tx::helper {

class EventHub {
public:
  EventHub();
  ~EventHub();

  void set_hello_provider(std::function<tx::json::Value()> fn);

  // Handles an authenticated WebSocket upgrade on /v1/events.
  void accept_ws(tx::net::Socket&& sock, const tx::net::HttpRequest& req);

  // Broadcasts an event to standard CEP clients (not relays, unless relay_event=true).
  void broadcast(const tx::json::Value& event);

  // Coalesced 10 Hz broadcast for job.progress events.
  void emit_job_progress(const std::string& job_id, double progress, const std::string& stage, int64_t eta_ms = -1);

  // MCP-specific routing (NATIVE_STACK §9.5)
  void send_to_background(const tx::json::Value& event);
  void send_to_relays(const tx::json::Value& event);
  void send_to_relay_scope(const std::string& relay_id, const tx::json::Value& event);
  [[nodiscard]] bool has_background_client() const;

  void stop_all();

private:
  struct Client {
    std::string id;
    std::string role;       // "background" | "panel" | "mcp-relay"
    std::string call_scope; // relayId for mcp-relay
    tx::net::Socket sock;
    std::mutex send_mutex;
    std::deque<std::vector<uint8_t>> outbound;
    std::atomic<bool> closed{false};
    int missed_pongs = 0;
  };

  void enqueue_frame(const std::shared_ptr<Client>& c, const std::vector<uint8_t>& frame);
  void pump_client(std::shared_ptr<Client> client);

  mutable std::mutex clients_mutex_;
  std::vector<std::shared_ptr<Client>> clients_;
  std::function<tx::json::Value()> hello_provider_;

  std::mutex throttle_mutex_;
  std::map<std::string, int64_t> last_progress_ms_;
  std::atomic<bool> stopping_{false};
};

} // namespace tx::helper
