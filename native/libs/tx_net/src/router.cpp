// spec: NATIVE_STACK §9.2, §10
#include "tx/net/router.hpp"

#include "tx/base/strings.hpp"

namespace tx::net {

namespace {
std::vector<std::string> split_path_segments(std::string_view path) {
  std::vector<std::string> out;
  for (const auto& s : split(path, '/')) {
    if (!s.empty()) out.push_back(s);
  }
  return out;
}
} // namespace

void Router::add(std::string method, std::string pattern, HttpHandler handler) {
  Route r;
  r.method = to_upper_ascii(method);
  r.segments = split_path_segments(pattern);
  r.handler = std::move(handler);
  routes_.push_back(std::move(r));
}

std::optional<HttpResponse> Router::dispatch(HttpRequest& req) const {
  const std::string req_method = to_upper_ascii(req.method);
  const auto req_segs = split_path_segments(req.path);

  for (const auto& route : routes_) {
    if (route.method != req_method) continue;
    if (route.segments.size() != req_segs.size()) continue;

    std::map<std::string, std::string> matched_params;
    bool match = true;
    for (size_t i = 0; i < route.segments.size(); ++i) {
      const auto& pat = route.segments[i];
      if (pat.size() >= 2 && pat.front() == '{' && pat.back() == '}') {
        matched_params[pat.substr(1, pat.size() - 2)] = req_segs[i];
      } else if (pat != req_segs[i]) {
        match = false;
        break;
      }
    }
    if (match) {
      req.params = std::move(matched_params);
      return route.handler(req);
    }
  }
  return std::nullopt;
}

} // namespace tx::net
