// spec: ARCHITECTURE §4.2, NATIVE_STACK §9.2, §10
#include "api/auth.hpp"

#include "tx/base/crypto.hpp"
#include "tx/base/strings.hpp"
#include "tx/net/websocket.hpp"

namespace tx::helper::api {

std::optional<tx::net::HttpResponse> check_host_and_origin(const tx::net::HttpRequest& req, uint16_t port) {
  const std::string host = tx::to_lower_ascii(req.header("host"));
  const std::string allowed_ip = "127.0.0.1:" + std::to_string(port);
  const std::string allowed_lh = "localhost:" + std::to_string(port);
  if (host != allowed_ip && host != allowed_lh) {
    return tx::net::HttpResponse::error(421, "FORBIDDEN", "Invalid Host header");
  }

  const auto origin_it = req.headers.find("origin");
  if (origin_it != req.headers.end()) {
    const std::string& origin = origin_it->second;
    if (origin != "null" && !tx::starts_with(tx::to_lower_ascii(origin), "file://")) {
      return tx::net::HttpResponse::error(403, "FORBIDDEN", "Foreign Origin rejected");
    }
  }
  return std::nullopt;
}

bool check_bearer_token(const tx::net::HttpRequest& req, std::string_view expected_token) {
  const std::string auth = req.header("authorization");
  if (!tx::starts_with(auth, "Bearer ")) return false;
  return tx::crypto::constant_time_equal(std::string_view(auth).substr(7), expected_token);
}

std::optional<tx::net::HttpResponse> enforce_request_security(const tx::net::HttpRequest& req,
                                                              uint16_t port,
                                                              std::string_view expected_token) {
  if (auto blocked = check_host_and_origin(req, port)) {
    return blocked;
  }

  // Unauthenticated /v1/ping allowed
  if (req.method == "GET" && req.path == "/v1/ping") {
    return std::nullopt;
  }

  // WebSocket upgrade authenticates via Sec-WebSocket-Protocol: texther.v1, auth.<token>
  if (req.path == "/v1/events" && tx::to_lower_ascii(req.header("upgrade")) == "websocket") {
    const std::string proto = req.header("sec-websocket-protocol");
    if (!tx::net::ws::validate_subprotocol_auth(proto, expected_token)) {
      return tx::net::HttpResponse::empty(401);
    }
    return std::nullopt;
  }

  if (!check_bearer_token(req, expected_token)) {
    return tx::net::HttpResponse::empty(401);
  }
  return std::nullopt;
}

} // namespace tx::helper::api
