// spec: NATIVE_STACK §2, §9.2, ARCHITECTURE §4.2 (127.0.0.1 only)
#pragma once

#include <atomic>
#include <cstdint>
#include <span>
#include <string>
#include <string_view>
#include <vector>

#include "tx/base/result.hpp"

namespace tx::net {

class Socket {
public:
  Socket();
  ~Socket();

  Socket(const Socket&) = delete;
  Socket& operator=(const Socket&) = delete;
  Socket(Socket&& other) noexcept;
  Socket& operator=(Socket&& other) noexcept;

  static Result<void> init_subsystem();

  // Binds exclusively to 127.0.0.1:<port> (port=0 picks ephemeral port).
  static Result<Socket> listen_loopback(uint16_t port, uint16_t& bound_port);
  // Connects exclusively to 127.0.0.1:<port>.
  static Result<Socket> connect_loopback(uint16_t port, int timeout_ms = 5000);

  Result<Socket> accept();
  Result<size_t> recv_some(std::span<uint8_t> buf);
  Result<void> send_all(std::span<const uint8_t> data);
  Result<void> send_all(std::string_view data);
  Result<void> set_timeouts(int recv_ms, int send_ms);
  void shutdown() noexcept;
  void close() noexcept;
  [[nodiscard]] bool valid() const noexcept;
  [[nodiscard]] intptr_t native_handle() const noexcept { return handle_.load(std::memory_order_acquire); }

private:
  explicit Socket(intptr_t h) : handle_(h) {}
  std::atomic<intptr_t> handle_;
};

// Local-only HTTP/1.1 client for loopback IPC (CLI uri, MCP relay, ControlSurface).
struct LocalHttpResponse {
  int status = 0;
  std::string body;
};

Result<LocalHttpResponse> local_http_request(uint16_t port,
                                             std::string_view method,
                                             std::string_view path,
                                             std::string_view bearer_token,
                                             std::string_view json_body = {},
                                             int timeout_ms = 30000);

} // namespace tx::net
