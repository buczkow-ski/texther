// spec: NATIVE_STACK §9.2, ARCHITECTURE §4.2
#include "tx/net/http_server.hpp"

#include "tx/base/log.hpp"
#include "tx/base/strings.hpp"

namespace tx::net {

HttpServer::HttpServer() = default;

HttpServer::~HttpServer() {
  stop();
}

void HttpServer::set_guard(GuardFn guard) {
  guard_ = std::move(guard);
}

void HttpServer::set_router(Router router) {
  router_ = std::move(router);
}

void HttpServer::set_ws_handler(std::string path, WsUpgradeHandler handler) {
  ws_path_ = std::move(path);
  ws_handler_ = std::move(handler);
}

Result<uint16_t> HttpServer::start(uint16_t port) {
  uint16_t actual_port = 0;
  auto sock = Socket::listen_loopback(port, actual_port);
  if (!sock) return sock.error();
  listener_ = std::move(sock.value());
  port_ = actual_port;
  running_.store(true, std::memory_order_release);
  acceptor_ = std::jthread([this]() { accept_loop(); });
  return port_;
}

void HttpServer::stop() {
  const bool was_running = running_.exchange(false, std::memory_order_acq_rel);
  if (!was_running) return;
  listener_.close();
  if (acceptor_.joinable()) {
    acceptor_.join();
  }
  // Wake any idle keep-alive sockets immediately so stop() does not hang up to 30 s
  {
    std::lock_guard<std::mutex> lk(active_socks_mutex_);
    for (Socket* s : active_socks_) {
      if (s) s->shutdown();
    }
  }
  // Wait for all active connection workers to finish before destroying HttpServer (M14)
  std::unique_lock<std::mutex> lk(workers_mutex_);
  workers_cv_.wait(lk, [this]() { return active_connections_.load(std::memory_order_acquire) == 0; });
}

void HttpServer::accept_loop() {
  while (running_.load(std::memory_order_acquire)) {
    auto client_res = listener_.accept();
    if (!client_res) {
      if (!running_.load(std::memory_order_acquire)) break;
      continue;
    }
    Socket client = std::move(client_res.value());
    if (active_connections_.load(std::memory_order_acquire) >= kMaxConnections) {
      const auto resp = HttpResponse::error(503, "BUSY", "Maximum concurrent connections reached");
      (void)client.send_all(resp.serialize(false));
      client.close();
      continue;
    }
    active_connections_.fetch_add(1, std::memory_order_acq_rel);
    std::thread([this, c = std::move(client)]() mutable {
      handle_connection(std::move(c));
      if (active_connections_.fetch_sub(1, std::memory_order_acq_rel) == 1) {
        std::lock_guard<std::mutex> lk(workers_mutex_);
        workers_cv_.notify_all();
      }
    }).detach();
  }
}

void HttpServer::handle_connection(Socket client) {
  (void)client.set_timeouts(kIdleTimeoutMs, kIdleTimeoutMs);
  struct ActiveSockGuard {
    HttpServer* self;
    Socket* sock;
    bool active = true;
    ActiveSockGuard(HttpServer* srv, Socket* s) : self(srv), sock(s) {
      std::lock_guard<std::mutex> lk(self->active_socks_mutex_);
      self->active_socks_.insert(sock);
    }
    void release() {
      if (!active) return;
      active = false;
      std::lock_guard<std::mutex> lk(self->active_socks_mutex_);
      self->active_socks_.erase(sock);
    }
    ~ActiveSockGuard() { release(); }
  } sock_guard(this, &client);

  std::string buffer;
  uint8_t chunk[8192];

  while (running_.load(std::memory_order_acquire)) {
    auto parsed = parse_http_request(buffer);
    while (parsed.status == ParseStatus::Incomplete) {
      auto r = client.recv_some(chunk);
      if (!r || r.value() == 0) return;
      buffer.append(reinterpret_cast<const char*>(chunk), r.value());
      parsed = parse_http_request(buffer);
    }

    if (parsed.status == ParseStatus::Error) {
      const auto resp = HttpResponse::error(parsed.http_error_status, "BAD_REQUEST", parsed.error_message);
      (void)client.send_all(resp.serialize(false));
      return;
    }

    HttpRequest req = std::move(parsed.request);
    buffer.erase(0, parsed.bytes_consumed);

    if (guard_) {
      if (auto blocked = guard_(req, port_)) {
        (void)client.send_all(blocked->serialize(false));
        return;
      }
    }

    // Check WebSocket upgrade
    if (ws_handler_ && req.path == ws_path_ &&
        to_lower_ascii(req.header("upgrade")) == "websocket") {
      sock_guard.release();
      ws_handler_(std::move(client), req);
      return;
    }

    HttpResponse resp;
    try {
      auto routed = router_.dispatch(req);
      if (routed) {
        resp = std::move(*routed);
      } else {
        resp = HttpResponse::error(404, "NOT_FOUND", "Endpoint not found");
      }
    } catch (const std::exception& e) {
      tx::log::error(std::string("Unhandled route exception: ") + e.what());
      resp = HttpResponse::error(500, "INTERNAL", "Internal server error");
    } catch (...) {
      tx::log::error("Unhandled unknown route exception");
      resp = HttpResponse::error(500, "INTERNAL", "Internal server error");
    }

    const bool keep_alive = req.keep_alive() && resp.status < 500;
    if (!client.send_all(resp.serialize(keep_alive))) return;
    if (!keep_alive) return;
  }
}

} // namespace tx::net
