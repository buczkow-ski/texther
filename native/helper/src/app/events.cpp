// spec: NATIVE_STACK §9.2, §9.5, ARCHITECTURE §4.5
#include "app/events.hpp"

#include <algorithm>
#include <thread>

#include "tx/base/log.hpp"
#include "tx/base/time.hpp"
#include "tx/base/uuid.hpp"
#include "tx/net/websocket.hpp"

namespace tx::helper {

EventHub::EventHub() = default;
EventHub::~EventHub() { stop_all(); }

void EventHub::set_hello_provider(std::function<tx::json::Value()> fn) {
  hello_provider_ = std::move(fn);
}

void EventHub::accept_ws(tx::net::Socket&& sock, const tx::net::HttpRequest& req) {
  const std::string key = req.header("sec-websocket-key");
  if (key.empty()) {
    sock.close();
    return;
  }
  const std::string handshake = tx::net::ws::build_handshake_response(key, "texther.v1");
  if (!sock.send_all(handshake)) {
    sock.close();
    return;
  }

  auto client = std::make_shared<Client>();
  client->id = tx::generate_uuid_v4();
  client->role = req.query_param("role");
  if (client->role.empty()) client->role = "background";
  client->call_scope = req.query_param("callScope");
  client->sock = std::move(sock);
  (void)client->sock.set_timeouts(5000, 5000);

  {
    std::lock_guard<std::mutex> lock(clients_mutex_);
    clients_.push_back(client);
  }

  // Send initial `hello` event immediately
  if (hello_provider_) {
    tx::json::Value hello = tx::json::Value::object();
    hello["type"] = "hello";
    hello["health"] = hello_provider_();
    enqueue_frame(client, tx::net::ws::encode_text(tx::json::stringify(hello)));
  }

  pump_client(client);

  {
    std::lock_guard<std::mutex> lock(clients_mutex_);
    clients_.erase(std::remove(clients_.begin(), clients_.end(), client), clients_.end());
  }
}

void EventHub::enqueue_frame(const std::shared_ptr<Client>& c, const std::vector<uint8_t>& frame) {
  if (!c || c->closed.load(std::memory_order_acquire)) return;
  std::lock_guard<std::mutex> lock(c->send_mutex);
  if (c->outbound.size() >= tx::net::ws::kMaxWsOutboundQueue) {
    // Drop client with 1008 policy violation on queue overflow (NATIVE_STACK §9.2)
    (void)c->sock.send_all(tx::net::ws::encode_close(1008, "Outbound queue overflow"));
    c->closed.store(true, std::memory_order_release);
    c->sock.close();
    return;
  }
  c->outbound.push_back(frame);
  while (!c->outbound.empty() && !c->closed.load(std::memory_order_acquire)) {
    const auto& next = c->outbound.front();
    if (!c->sock.send_all(next)) {
      c->closed.store(true, std::memory_order_release);
      c->sock.close();
      break;
    }
    c->outbound.pop_front();
  }
}

void EventHub::pump_client(std::shared_ptr<Client> client) {
  std::vector<uint8_t> buf;
  uint8_t chunk[4096];
  tx::net::ws::MessageAssembler assembler;
  int64_t last_ping_ms = tx::monotonic_ms();

  while (!stopping_.load(std::memory_order_acquire) && !client->closed.load(std::memory_order_acquire)) {
    auto r = client->sock.recv_some(chunk);
    const int64_t now = tx::monotonic_ms();
    if (!r) {
      // Only treat socket recv timeouts as idle ticks; break immediately on fatal disconnect errors
      // (WSAECONNRESET / WSAECONNABORTED / closed) so pump_client never busy-spins at 100% CPU.
      if (r.error().code != "TIMEOUT") {
        break;
      }
      // Timeout tick: send ping every 20 s, close after 2 missed pongs (NATIVE_STACK §9.2)
      if (now - last_ping_ms >= 20000) {
        if (client->missed_pongs >= 2) {
          enqueue_frame(client, tx::net::ws::encode_close(1001, "Ping timeout"));
          break;
        }
        ++client->missed_pongs;
        last_ping_ms = now;
        enqueue_frame(client, tx::net::ws::encode_ping());
      }
      continue;
    }
    if (r.value() == 0) break;
    buf.insert(buf.end(), chunk, chunk + r.value());

    while (!buf.empty()) {
      auto dec = tx::net::ws::decode_frame(buf, true /* client frames MUST be masked */);
      if (dec.status == tx::net::ws::DecodeResult::Status::Incomplete) break;
      if (dec.status == tx::net::ws::DecodeResult::Status::ProtocolError) {
        enqueue_frame(client, tx::net::ws::encode_close(dec.close_code, "Protocol error"));
        client->closed.store(true, std::memory_order_release);
        break;
      }
      buf.erase(buf.begin(), buf.begin() + static_cast<std::ptrdiff_t>(dec.bytes_consumed));
      const auto& f = dec.frame;
      if (f.opcode == tx::net::ws::Opcode::Close) {
        enqueue_frame(client, tx::net::ws::encode_close(1000));
        client->closed.store(true, std::memory_order_release);
        break;
      }
      if (f.opcode == tx::net::ws::Opcode::Ping) {
        enqueue_frame(client, tx::net::ws::encode_pong(f.payload));
        continue;
      }
      if (f.opcode == tx::net::ws::Opcode::Pong) {
        client->missed_pongs = 0;
        continue;
      }
      auto msg = assembler.push(f);
      if (!msg) {
        enqueue_frame(client, tx::net::ws::encode_close(1002, "Invalid frame sequence"));
        client->closed.store(true, std::memory_order_release);
        break;
      }
    }
  }
  client->closed.store(true, std::memory_order_release);
  {
    std::lock_guard<std::mutex> lock(client->send_mutex);
    client->sock.close();
  }
}

void EventHub::broadcast(const tx::json::Value& event) {
  const auto frame = tx::net::ws::encode_text(tx::json::stringify(event));
  std::vector<std::shared_ptr<Client>> snap;
  {
    std::lock_guard<std::mutex> lock(clients_mutex_);
    snap = clients_;
  }
  for (const auto& c : snap) {
    if (c->role != "mcp-relay") enqueue_frame(c, frame);
  }
}

void EventHub::emit_job_progress(const std::string& job_id,
                                 double progress,
                                 const std::string& stage,
                                 int64_t eta_ms) {
  const int64_t now = tx::monotonic_ms();
  {
    std::lock_guard<std::mutex> lock(throttle_mutex_);
    auto it = last_progress_ms_.find(job_id);
    if (progress < 1.0 && it != last_progress_ms_.end() && (now - it->second) < 100) {
      return; // 10 Hz coalescing (NATIVE_STACK §9.2)
    }
    last_progress_ms_[job_id] = now;
  }

  tx::json::Value ev = tx::json::Value::object();
  ev["type"] = "job.progress";
  ev["jobId"] = job_id;
  ev["progress"] = std::clamp(progress, 0.0, 1.0);
  ev["stage"] = stage;
  if (eta_ms >= 0) ev["etaMs"] = eta_ms;
  broadcast(ev);
}

void EventHub::send_to_background(const tx::json::Value& event) {
  const auto frame = tx::net::ws::encode_text(tx::json::stringify(event));
  std::vector<std::shared_ptr<Client>> snap;
  {
    std::lock_guard<std::mutex> lock(clients_mutex_);
    snap = clients_;
  }
  for (const auto& c : snap) {
    if (c->role == "background") enqueue_frame(c, frame);
  }
}

void EventHub::send_to_relays(const tx::json::Value& event) {
  const auto frame = tx::net::ws::encode_text(tx::json::stringify(event));
  std::vector<std::shared_ptr<Client>> snap;
  {
    std::lock_guard<std::mutex> lock(clients_mutex_);
    snap = clients_;
  }
  for (const auto& c : snap) {
    if (c->role == "mcp-relay") enqueue_frame(c, frame);
  }
}

void EventHub::send_to_relay_scope(const std::string& relay_id, const tx::json::Value& event) {
  const auto frame = tx::net::ws::encode_text(tx::json::stringify(event));
  std::vector<std::shared_ptr<Client>> snap;
  {
    std::lock_guard<std::mutex> lock(clients_mutex_);
    snap = clients_;
  }
  for (const auto& c : snap) {
    if (c->role == "mcp-relay" && (relay_id.empty() || c->call_scope == relay_id)) {
      enqueue_frame(c, frame);
    }
  }
}

bool EventHub::has_background_client() const {
  std::lock_guard<std::mutex> lock(clients_mutex_);
  for (const auto& c : clients_) {
    if (c->role == "background" && !c->closed.load(std::memory_order_acquire)) return true;
  }
  return false;
}

void EventHub::stop_all() {
  stopping_.store(true, std::memory_order_release);
  std::vector<std::shared_ptr<Client>> snap;
  {
    std::lock_guard<std::mutex> lock(clients_mutex_);
    snap = clients_;
  }
  for (const auto& c : snap) {
    c->closed.store(true, std::memory_order_release);
    c->sock.shutdown();
    std::lock_guard<std::mutex> lock(c->send_mutex);
    c->sock.close();
  }
}

} // namespace tx::helper
