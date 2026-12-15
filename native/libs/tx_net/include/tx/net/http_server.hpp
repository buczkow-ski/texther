// spec: NATIVE_STACK §9.2, ARCHITECTURE §4.2
#pragma once

#include <atomic>
#include <condition_variable>
#include <cstdint>
#include <functional>
#include <mutex>
#include <optional>
#include <set>
#include <string>
#include <thread>

#include "tx/base/result.hpp"
#include "tx/net/http_parser.hpp"
#include "tx/net/router.hpp"
#include "tx/net/socket.hpp"

namespace tx::net {

class HttpServer {
public:
  using GuardFn = std::function<std::optional<HttpResponse>(const HttpRequest&, uint16_t port)>;
  using WsUpgradeHandler = std::function<void(Socket&&, const HttpRequest&)>;

  static constexpr int kMaxConnections = 32;
  static constexpr int kIdleTimeoutMs = 30000;

  HttpServer();
  ~HttpServer();

  HttpServer(const HttpServer&) = delete;
  HttpServer& operator=(const HttpServer&) = delete;

  void set_guard(GuardFn guard);
  void set_router(Router router);
  void set_ws_handler(std::string path, WsUpgradeHandler handler);

  Result<uint16_t> start(uint16_t port = 0);
  void stop();
  [[nodiscard]] uint16_t port() const noexcept { return port_; }
  [[nodiscard]] bool running() const noexcept { return running_.load(std::memory_order_acquire); }

private:
  void accept_loop();
  void handle_connection(Socket client);

  Socket listener_;
  uint16_t port_ = 0;
  std::atomic<bool> running_{false};
  std::atomic<int> active_connections_{0};
  std::mutex workers_mutex_;
  std::condition_variable workers_cv_;
  std::mutex active_socks_mutex_;
  std::set<Socket*> active_socks_;
  std::jthread acceptor_;

  GuardFn guard_;
  Router router_;
  std::string ws_path_;
  WsUpgradeHandler ws_handler_;
};

} // namespace tx::net
