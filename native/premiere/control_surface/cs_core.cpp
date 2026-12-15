// spec: NATIVE_STACK §8.3
#include "cs_core.hpp"

#include <chrono>
#include <thread>

#include "tx/base/fs.hpp"
#include "tx/base/json.hpp"
#include "tx/net/socket.hpp"

namespace tx::cs {

CsResponse handle_request(const CsRequest& req, CsHost& host) {
  CsResponse res;
  res.req_id = req.req_id;
  if (req.op == "command") {
    res.ok = host.execute_command(req.command_id);
    if (!res.ok) res.error = "Command execution unsupported or failed";
  } else if (req.op == "play") {
    res.ok = host.play();
    if (!res.ok) res.error = "Play transport failed";
  } else if (req.op == "stop") {
    res.ok = host.stop();
    if (!res.ok) res.error = "Stop transport failed";
  } else if (req.op == "list") {
    res.ok = true;
    res.commands = host.available_commands();
  } else {
    res.ok = false;
    res.error = "Unknown control surface op: " + req.op;
  }
  return res;
}

ControlSurfaceBridge::ControlSurfaceBridge(CsHost& host, std::filesystem::path session_file)
    : host_(host), session_file_(std::move(session_file)) {}

ControlSurfaceBridge::~ControlSurfaceBridge() { stop(); }

void ControlSurfaceBridge::start() {
  if (running_.exchange(true, std::memory_order_acq_rel)) return;
  worker_ = std::jthread([this]() { poll_loop(); });
}

void ControlSurfaceBridge::stop() {
  if (!running_.exchange(false, std::memory_order_acq_rel)) return;
  if (worker_.joinable()) worker_.join();
}

void ControlSurfaceBridge::poll_loop() {
  while (running_.load(std::memory_order_acquire)) {
    auto text = tx::fs::read_text(session_file_);
    if (!text) {
      std::this_thread::sleep_for(std::chrono::seconds(2));
      continue;
    }
    auto sess = tx::json::parse(text.value());
    if (!sess || !sess.value().is_object()) {
      std::this_thread::sleep_for(std::chrono::seconds(2));
      continue;
    }
    const auto* port_v = sess.value().find("port");
    const auto* tok_v = sess.value().find("token");
    if (!port_v || !tok_v || !tok_v->is_string()) {
      std::this_thread::sleep_for(std::chrono::seconds(2));
      continue;
    }
    const uint16_t port = static_cast<uint16_t>(port_v->as_int(0));
    const std::string token = tok_v->as_string();
    if (port == 0 || token.empty()) {
      std::this_thread::sleep_for(std::chrono::seconds(2));
      continue;
    }

    auto poll_res = tx::net::local_http_request(port, "GET", "/v1/cs/poll?wait=25", token, {}, 30000);
    if (!poll_res || poll_res.value().status != 200) {
      std::this_thread::sleep_for(std::chrono::seconds(2));
      continue;
    }

    auto body = tx::json::parse(poll_res.value().body);
    if (!body || !body.value().is_object()) continue;
    const auto* reqs = body.value().find("requests");
    if (!reqs || !reqs->is_array()) continue;

    for (const auto& item : reqs->as_array()) {
      if (!item.is_object()) continue;
      CsRequest cr;
      if (auto* v = item.find("reqId")) cr.req_id = v->as_string_or("");
      if (auto* v = item.find("op")) cr.op = v->as_string_or("");
      if (auto* v = item.find("commandId")) cr.command_id = v->as_string_or("");
      if (cr.req_id.empty()) continue;

      const auto resp = handle_request(cr, host_);
      tx::json::Value payload = tx::json::Value::object();
      payload["reqId"] = resp.req_id;
      payload["ok"] = resp.ok;
      if (!resp.error.empty()) payload["error"] = resp.error;
      if (!resp.commands.empty()) {
        tx::json::Value arr = tx::json::Value::array();
        for (const auto& c : resp.commands) arr.as_array().emplace_back(c);
        payload["commands"] = std::move(arr);
      }
      (void)tx::net::local_http_request(port, "POST", "/v1/cs/result", token, tx::json::stringify(payload), 5000);
    }
  }
}

} // namespace tx::cs
