// spec: ARCHITECTURE §4.2, NATIVE_STACK §9.2, §10
#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <string_view>

#include "tx/net/http_parser.hpp"

namespace tx::helper::api {

struct AuthConfig {
  std::string token;
};

// Checks Host (421) and Origin (403) rules (applied to every request including /v1/ping).
std::optional<tx::net::HttpResponse> check_host_and_origin(const tx::net::HttpRequest& req, uint16_t port);

// Constant-time Bearer token check (returns 401 with empty body on failure).
bool check_bearer_token(const tx::net::HttpRequest& req, std::string_view expected_token);

// Full request guard (allows /v1/ping without auth, checks WS subprotocol for /v1/events).
std::optional<tx::net::HttpResponse> enforce_request_security(const tx::net::HttpRequest& req,
                                                              uint16_t port,
                                                              std::string_view expected_token);

} // namespace tx::helper::api
