// spec: NATIVE_STACK §9.2, §10
#pragma once

#include <functional>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "tx/net/http_parser.hpp"

namespace tx::net {

using HttpHandler = std::function<HttpResponse(const HttpRequest&)>;

class Router {
public:
  void add(std::string method, std::string pattern, HttpHandler handler);
  std::optional<HttpResponse> dispatch(HttpRequest& req) const;

private:
  struct Route {
    std::string method;
    std::vector<std::string> segments;
    HttpHandler handler;
  };
  std::vector<Route> routes_;
};

} // namespace tx::net
