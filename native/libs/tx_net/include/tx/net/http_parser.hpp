// spec: NATIVE_STACK §9.2, §10, ARCHITECTURE §4.2, §4.3
#pragma once

#include <cstddef>
#include <map>
#include <string>
#include <string_view>

#include "tx/base/json.hpp"
#include "tx/base/result.hpp"

namespace tx::net {

constexpr size_t kMaxHttpHeaderBytes = 16 * 1024;
constexpr size_t kMaxHttpBodyBytes = 8 * 1024 * 1024;

struct HttpRequest {
  std::string method;
  std::string target; // raw target including query
  std::string path;   // decoded path without query
  std::string query;  // raw query after '?'
  std::string version;
  std::map<std::string, std::string> headers; // lowercased keys
  std::map<std::string, std::string> params;  // route params
  std::string body;

  [[nodiscard]] std::string header(std::string_view lower_name) const;
  [[nodiscard]] std::string query_param(std::string_view name) const;
  [[nodiscard]] bool keep_alive() const;
};

struct HttpResponse {
  int status = 200;
  std::string reason = "OK";
  std::map<std::string, std::string> headers;
  std::string body;

  static HttpResponse json(int status, const tx::json::Value& val);
  static HttpResponse error(int status, std::string_view code, std::string_view message);
  static HttpResponse empty(int status);

  [[nodiscard]] std::string serialize(bool keep_alive) const;
};

enum class ParseStatus {
  Incomplete,
  Complete,
  Error,
};

struct ParseResult {
  ParseStatus status = ParseStatus::Incomplete;
  int http_error_status = 400;
  std::string error_message;
  size_t bytes_consumed = 0;
  HttpRequest request;
};

ParseResult parse_http_request(std::string_view buffer);
std::string url_decode(std::string_view s);
std::string status_reason(int status);

} // namespace tx::net
