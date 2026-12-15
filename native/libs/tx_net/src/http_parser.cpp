// spec: NATIVE_STACK §9.2, §10, ARCHITECTURE §4.2, §4.3
#include "tx/net/http_parser.hpp"

#include <cstdlib>

#include "tx/base/strings.hpp"

namespace tx::net {

std::string HttpRequest::header(std::string_view lower_name) const {
  const auto it = headers.find(to_lower_ascii(lower_name));
  return it == headers.end() ? std::string{} : it->second;
}

std::string HttpRequest::query_param(std::string_view name) const {
  if (query.empty()) return {};
  for (const auto& pair : split(query, '&')) {
    const size_t eq = pair.find('=');
    const std::string key = (eq == std::string::npos) ? pair : pair.substr(0, eq);
    if (key == name) {
      return (eq == std::string::npos) ? std::string{} : url_decode(pair.substr(eq + 1));
    }
  }
  return {};
}

bool HttpRequest::keep_alive() const {
  const std::string conn = to_lower_ascii(header("connection"));
  if (version == "HTTP/1.1") {
    return conn.find("close") == std::string::npos;
  }
  return conn.find("keep-alive") != std::string::npos;
}

std::string status_reason(int status) {
  switch (status) {
    case 101: return "Switching Protocols";
    case 200: return "OK";
    case 202: return "Accepted";
    case 204: return "No Content";
    case 400: return "Bad Request";
    case 401: return "Unauthorized";
    case 403: return "Forbidden";
    case 404: return "Not Found";
    case 405: return "Method Not Allowed";
    case 409: return "Conflict";
    case 411: return "Length Required";
    case 413: return "Payload Too Large";
    case 421: return "Misdirected Request";
    case 429: return "Too Many Requests";
    case 500: return "Internal Server Error";
    case 501: return "Not Implemented";
    case 503: return "Service Unavailable";
    default: return "OK";
  }
}

HttpResponse HttpResponse::json(int status, const tx::json::Value& val) {
  HttpResponse res;
  res.status = status;
  res.reason = status_reason(status);
  res.headers["Content-Type"] = "application/json; charset=utf-8";
  res.body = tx::json::stringify(val);
  return res;
}

HttpResponse HttpResponse::error(int status, std::string_view code, std::string_view message) {
  tx::json::Value err = tx::json::Value::object();
  err["code"] = std::string(code);
  err["message"] = std::string(message);
  tx::json::Value root = tx::json::Value::object();
  root["error"] = std::move(err);
  return json(status, root);
}

HttpResponse HttpResponse::empty(int status) {
  HttpResponse res;
  res.status = status;
  res.reason = status_reason(status);
  return res;
}

std::string HttpResponse::serialize(bool keep_alive) const {
  std::string out;
  out.reserve(256 + body.size());
  out += "HTTP/1.1 " + std::to_string(status) + " " + (reason.empty() ? status_reason(status) : reason) + "\r\n";
  bool has_cl = false;
  bool has_conn = false;
  for (const auto& [k, v] : headers) {
    const auto lk = to_lower_ascii(k);
    if (lk == "content-length") has_cl = true;
    if (lk == "connection") has_conn = true;
    out += k + ": " + v + "\r\n";
  }
  if (!has_cl) {
    out += "Content-Length: " + std::to_string(body.size()) + "\r\n";
  }
  if (!has_conn) {
    out += keep_alive ? "Connection: keep-alive\r\n" : "Connection: close\r\n";
  }
  out += "\r\n";
  out += body;
  return out;
}

std::string url_decode(std::string_view s) {
  std::string out;
  out.reserve(s.size());
  auto hex = [](char c) -> int {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return 10 + (c - 'a');
    if (c >= 'A' && c <= 'F') return 10 + (c - 'A');
    return -1;
  };
  for (size_t i = 0; i < s.size(); ++i) {
    if (s[i] == '%' && i + 2 < s.size()) {
      const int hi = hex(s[i + 1]);
      const int lo = hex(s[i + 2]);
      if (hi >= 0 && lo >= 0) {
        out.push_back(static_cast<char>((hi << 4) | lo));
        i += 2;
        continue;
      }
    } else if (s[i] == '+') {
      out.push_back(' ');
      continue;
    }
    out.push_back(s[i]);
  }
  return out;
}

ParseResult parse_http_request(std::string_view buffer) {
  ParseResult res;
  const size_t header_end = buffer.find("\r\n\r\n");
  if (header_end == std::string_view::npos) {
    if (buffer.size() > kMaxHttpHeaderBytes) {
      res.status = ParseStatus::Error;
      res.http_error_status = 431;
      res.error_message = "HTTP headers exceed 16 KiB limit";
    }
    return res;
  }
  if (header_end + 4 > kMaxHttpHeaderBytes) {
    res.status = ParseStatus::Error;
    res.http_error_status = 431;
    res.error_message = "HTTP headers exceed 16 KiB limit";
    return res;
  }

  const std::string_view header_block = buffer.substr(0, header_end);
  const size_t first_crlf = header_block.find("\r\n");
  const std::string_view req_line =
      (first_crlf == std::string_view::npos) ? header_block : header_block.substr(0, first_crlf);

  const size_t sp1 = req_line.find(' ');
  const size_t sp2 = (sp1 == std::string_view::npos) ? std::string_view::npos : req_line.find(' ', sp1 + 1);
  if (sp1 == std::string_view::npos || sp2 == std::string_view::npos || sp1 == 0 || sp2 == sp1 + 1) {
    res.status = ParseStatus::Error;
    res.http_error_status = 400;
    res.error_message = "Malformed HTTP request line";
    return res;
  }

  res.request.method = std::string(req_line.substr(0, sp1));
  res.request.target = std::string(req_line.substr(sp1 + 1, sp2 - sp1 - 1));
  res.request.version = std::string(req_line.substr(sp2 + 1));
  if (res.request.version != "HTTP/1.1" && res.request.version != "HTTP/1.0") {
    res.status = ParseStatus::Error;
    res.http_error_status = 400;
    res.error_message = "Unsupported HTTP version";
    return res;
  }

  const size_t qpos = res.request.target.find('?');
  if (qpos == std::string::npos) {
    res.request.path = url_decode(res.request.target);
  } else {
    res.request.path = url_decode(res.request.target.substr(0, qpos));
    res.request.query = res.request.target.substr(qpos + 1);
  }

  size_t pos = (first_crlf == std::string_view::npos) ? header_block.size() : first_crlf + 2;
  while (pos < header_block.size()) {
    size_t next = header_block.find("\r\n", pos);
    if (next == std::string_view::npos) next = header_block.size();
    const std::string_view line = header_block.substr(pos, next - pos);
    pos = next + 2;
    if (line.empty()) continue;
    const size_t colon = line.find(':');
    if (colon == std::string_view::npos || colon == 0) {
      res.status = ParseStatus::Error;
      res.http_error_status = 400;
      res.error_message = "Malformed HTTP header";
      return res;
    }
    const std::string key = to_lower_ascii(trim_ascii(line.substr(0, colon)));
    const std::string val = trim_ascii(line.substr(colon + 1));
    if (key.empty()) {
      res.status = ParseStatus::Error;
      res.http_error_status = 400;
      res.error_message = "Empty HTTP header name";
      return res;
    }
    auto it = res.request.headers.find(key);
    if (it == res.request.headers.end()) {
      res.request.headers[key] = val;
    } else {
      it->second += ", " + val;
    }
  }

  // Reject Transfer-Encoding (Content-Length only per NATIVE_STACK §9.2)
  if (res.request.headers.count("transfer-encoding") > 0) {
    res.status = ParseStatus::Error;
    res.http_error_status = 411;
    res.error_message = "Content-Length required (Transfer-Encoding unsupported)";
    return res;
  }

  size_t content_length = 0;
  auto cl_it = res.request.headers.find("content-length");
  if (cl_it != res.request.headers.end()) {
    if (cl_it->second.empty()) {
      res.status = ParseStatus::Error;
      res.http_error_status = 400;
      res.error_message = "Invalid Content-Length";
      return res;
    }
    for (char c : cl_it->second) {
      if (c < '0' || c > '9') {
        res.status = ParseStatus::Error;
        res.http_error_status = 400;
        res.error_message = "Invalid Content-Length";
        return res;
      }
    }
    content_length = static_cast<size_t>(std::strtoull(cl_it->second.c_str(), nullptr, 10));
    if (content_length > kMaxHttpBodyBytes) {
      res.status = ParseStatus::Error;
      res.http_error_status = 413;
      res.error_message = "Request body exceeds 8 MiB limit";
      return res;
    }
  }

  const size_t body_start = header_end + 4;
  if (buffer.size() < body_start + content_length) {
    res.status = ParseStatus::Incomplete;
    return res;
  }

  res.request.body.assign(buffer.substr(body_start, content_length));
  res.bytes_consumed = body_start + content_length;
  res.status = ParseStatus::Complete;
  return res;
}

} // namespace tx::net
