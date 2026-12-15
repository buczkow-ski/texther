// spec: NATIVE_STACK §2, §9.2, ARCHITECTURE §4.2 (127.0.0.1 only)
#include "tx/net/socket.hpp"

#include <cstring>
#include <mutex>

#include "tx/base/strings.hpp"

#ifdef _WIN32
#include <winsock2.h>
#include <ws2tcpip.h>
#else
#include <arpa/inet.h>
#include <cerrno>
#include <netinet/in.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>
#endif

namespace tx::net {

namespace {
#ifdef _WIN32
constexpr intptr_t kInvalidSocket = static_cast<intptr_t>(INVALID_SOCKET);
#else
constexpr intptr_t kInvalidSocket = -1;
#endif
} // namespace

Socket::Socket() : handle_(kInvalidSocket) {}

Socket::~Socket() {
  close();
}

Socket::Socket(Socket&& other) noexcept
    : handle_(other.handle_.exchange(kInvalidSocket, std::memory_order_acq_rel)) {}

Socket& Socket::operator=(Socket&& other) noexcept {
  if (this != &other) {
    close();
    handle_.store(other.handle_.exchange(kInvalidSocket, std::memory_order_acq_rel), std::memory_order_release);
  }
  return *this;
}

bool Socket::valid() const noexcept {
  return handle_.load(std::memory_order_acquire) != kInvalidSocket;
}

void Socket::shutdown() noexcept {
  const intptr_t h = handle_.load(std::memory_order_acquire);
  if (h == kInvalidSocket) return;
#ifdef _WIN32
  ::shutdown(static_cast<SOCKET>(h), SD_BOTH);
#else
  ::shutdown(static_cast<int>(h), SHUT_RDWR);
#endif
}

void Socket::close() noexcept {
  const intptr_t h = handle_.exchange(kInvalidSocket, std::memory_order_acq_rel);
  if (h == kInvalidSocket) return;
#ifdef _WIN32
  ::shutdown(static_cast<SOCKET>(h), SD_BOTH);
  ::closesocket(static_cast<SOCKET>(h));
#else
  ::shutdown(static_cast<int>(h), SHUT_RDWR);
  ::close(static_cast<int>(h));
#endif
}

Result<void> Socket::init_subsystem() {
#ifdef _WIN32
  static std::once_flag once;
  static int wsa_err = 0;
  std::call_once(once, []() {
    WSADATA wsa{};
    wsa_err = WSAStartup(MAKEWORD(2, 2), &wsa);
  });
  if (wsa_err != 0) {
    return make_error("INTERNAL", "WSAStartup failed");
  }
#endif
  return ok();
}

Result<Socket> Socket::listen_loopback(uint16_t port, uint16_t& bound_port) {
  auto init = init_subsystem();
  if (!init) return init.error();

#ifdef _WIN32
  SOCKET s = ::socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
  if (s == INVALID_SOCKET) return make_error("INTERNAL", "socket() failed");
  int opt = 1;
  ::setsockopt(s, SOL_SOCKET, SO_REUSEADDR, reinterpret_cast<const char*>(&opt), sizeof(opt));
#else
  int s = ::socket(AF_INET, SOCK_STREAM, 0);
  if (s < 0) return make_error("INTERNAL", "socket() failed");
  int opt = 1;
  ::setsockopt(s, SOL_SOCKET, SO_REUSEADDR, &opt, sizeof(opt));
#endif

  sockaddr_in addr{};
  addr.sin_family = AF_INET;
  addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK); // 127.0.0.1 ONLY
  addr.sin_port = htons(port);

  Socket sock(static_cast<intptr_t>(s));
  if (::bind(s, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) != 0) {
    return make_error("INTERNAL", "bind(127.0.0.1) failed");
  }
  if (::listen(s, 32) != 0) {
    return make_error("INTERNAL", "listen() failed");
  }

  sockaddr_in actual{};
  socklen_t len = sizeof(actual);
  if (::getsockname(s, reinterpret_cast<sockaddr*>(&actual), &len) != 0) {
    return make_error("INTERNAL", "getsockname() failed");
  }
  bound_port = ntohs(actual.sin_port);
  return sock;
}

Result<Socket> Socket::connect_loopback(uint16_t port, int timeout_ms) {
  auto init = init_subsystem();
  if (!init) return init.error();

#ifdef _WIN32
  SOCKET s = ::socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
  if (s == INVALID_SOCKET) return make_error("INTERNAL", "socket() failed");
#else
  int s = ::socket(AF_INET, SOCK_STREAM, 0);
  if (s < 0) return make_error("INTERNAL", "socket() failed");
#endif

  Socket sock(static_cast<intptr_t>(s));
  (void)sock.set_timeouts(timeout_ms, timeout_ms);

  sockaddr_in addr{};
  addr.sin_family = AF_INET;
  addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK); // 127.0.0.1 ONLY
  addr.sin_port = htons(port);

  if (::connect(s, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) != 0) {
    return make_error("UNSUPPORTED", "Failed to connect to 127.0.0.1");
  }
  return sock;
}

Result<Socket> Socket::accept() {
  const intptr_t h = handle_.load(std::memory_order_acquire);
  if (h == kInvalidSocket) return make_error("INTERNAL", "accept() on closed socket");
  sockaddr_in peer{};
  socklen_t len = sizeof(peer);
#ifdef _WIN32
  SOCKET c = ::accept(static_cast<SOCKET>(h), reinterpret_cast<sockaddr*>(&peer), &len);
  if (c == INVALID_SOCKET) return make_error("INTERNAL", "accept() failed");
#else
  int c = ::accept(static_cast<int>(h), reinterpret_cast<sockaddr*>(&peer), &len);
  if (c < 0) return make_error("INTERNAL", "accept() failed");
#endif
  return Socket(static_cast<intptr_t>(c));
}

Result<size_t> Socket::recv_some(std::span<uint8_t> buf) {
  const intptr_t h = handle_.load(std::memory_order_acquire);
  if (h == kInvalidSocket) return make_error("INTERNAL", "recv on closed socket");
#ifdef _WIN32
  const int n = ::recv(static_cast<SOCKET>(h), reinterpret_cast<char*>(buf.data()),
                       static_cast<int>(buf.size()), 0);
  if (n < 0) {
    const int err = WSAGetLastError();
    if (err == WSAETIMEDOUT) return make_error("TIMEOUT", "recv timed out");
    return make_error("INTERNAL", "recv failed (" + std::to_string(err) + ")");
  }
  return static_cast<size_t>(n);
#else
  const ssize_t n = ::recv(static_cast<int>(h), buf.data(), buf.size(), 0);
  if (n < 0) {
    if (errno == EAGAIN || errno == EWOULDBLOCK || errno == ETIMEDOUT) {
      return make_error("TIMEOUT", "recv timed out");
    }
    return make_error("INTERNAL", "recv failed (" + std::to_string(errno) + ")");
  }
  return static_cast<size_t>(n);
#endif
}

Result<void> Socket::send_all(std::span<const uint8_t> data) {
  const intptr_t h = handle_.load(std::memory_order_acquire);
  if (h == kInvalidSocket) return make_error("INTERNAL", "send on closed socket");
  size_t sent = 0;
  while (sent < data.size()) {
#ifdef _WIN32
    const int n = ::send(static_cast<SOCKET>(h),
                         reinterpret_cast<const char*>(data.data() + sent),
                         static_cast<int>(data.size() - sent), 0);
    if (n <= 0) return make_error("INTERNAL", "send failed");
    sent += static_cast<size_t>(n);
#else
    const ssize_t n = ::send(static_cast<int>(h), data.data() + sent, data.size() - sent, 0);
    if (n <= 0) return make_error("INTERNAL", "send failed");
    sent += static_cast<size_t>(n);
#endif
  }
  return ok();
}

Result<void> Socket::send_all(std::string_view data) {
  return send_all(std::span<const uint8_t>(reinterpret_cast<const uint8_t*>(data.data()), data.size()));
}

Result<void> Socket::set_timeouts(int recv_ms, int send_ms) {
  const intptr_t h = handle_.load(std::memory_order_acquire);
  if (h == kInvalidSocket) return make_error("INTERNAL", "set_timeouts on closed socket");
#ifdef _WIN32
  DWORD r = static_cast<DWORD>(recv_ms);
  DWORD s = static_cast<DWORD>(send_ms);
  ::setsockopt(static_cast<SOCKET>(h), SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&r), sizeof(r));
  ::setsockopt(static_cast<SOCKET>(h), SOL_SOCKET, SO_SNDTIMEO, reinterpret_cast<const char*>(&s), sizeof(s));
#else
  timeval r{recv_ms / 1000, (recv_ms % 1000) * 1000};
  timeval s{send_ms / 1000, (send_ms % 1000) * 1000};
  ::setsockopt(static_cast<int>(h), SOL_SOCKET, SO_RCVTIMEO, &r, sizeof(r));
  ::setsockopt(static_cast<int>(h), SOL_SOCKET, SO_SNDTIMEO, &s, sizeof(s));
#endif
  return ok();
}

Result<LocalHttpResponse> local_http_request(uint16_t port,
                                             std::string_view method,
                                             std::string_view path,
                                             std::string_view bearer_token,
                                             std::string_view json_body,
                                             int timeout_ms) {
  auto sock_res = Socket::connect_loopback(port, timeout_ms);
  if (!sock_res) return sock_res.error();
  Socket sock = std::move(sock_res.value());

  std::string req;
  req.reserve(256 + json_body.size());
  req += method;
  req += ' ';
  req += path;
  req += " HTTP/1.1\r\n";
  req += "Host: 127.0.0.1:" + std::to_string(port) + "\r\n";
  if (!bearer_token.empty()) {
    req += "Authorization: Bearer ";
    req += bearer_token;
    req += "\r\n";
  }
  if (!json_body.empty()) {
    req += "Content-Type: application/json; charset=utf-8\r\n";
    req += "Content-Length: " + std::to_string(json_body.size()) + "\r\n";
  } else if (method == "POST" || method == "PUT") {
    req += "Content-Length: 0\r\n";
  }
  req += "Connection: close\r\n\r\n";
  req += json_body;

  auto send_res = sock.send_all(req);
  if (!send_res) return send_res.error();

  std::string raw;
  uint8_t buf[8192];
  while (true) {
    auto r = sock.recv_some(buf);
    if (!r) break;
    if (r.value() == 0) break;
    raw.append(reinterpret_cast<const char*>(buf), r.value());
    if (raw.size() > 16 * 1024 * 1024) break;
  }

  const size_t sep = raw.find("\r\n\r\n");
  if (sep == std::string::npos) {
    return make_error("INTERNAL", "Malformed HTTP response from loopback daemon");
  }
  const size_t sp1 = raw.find(' ');
  if (sp1 == std::string::npos || sp1 >= sep) {
    return make_error("INTERNAL", "Malformed HTTP status line");
  }
  LocalHttpResponse out;
  out.status = std::atoi(raw.c_str() + sp1 + 1);
  out.body = raw.substr(sep + 4);
  return out;
}

} // namespace tx::net
