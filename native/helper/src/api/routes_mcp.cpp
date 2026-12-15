// spec: MCP_INTEGRATION §3.2, NATIVE_STACK §9.5, PLAN Phase 20
#include "api/routes_mcp.hpp"

#include <algorithm>
#include <chrono>
#include <vector>

#include "tx/base/time.hpp"
#include "tx/base/uuid.hpp"

namespace tx::helper::api {

McpBroker::McpBroker(EventHub& events) : events_(events) {}

void McpBroker::mount_routes(tx::net::Router& router) {
  router.add("PUT", "/v1/mcp/registry", [this](const tx::net::HttpRequest& r) { return handle_put_registry(r); });
  router.add("GET", "/v1/mcp/registry", [this](const tx::net::HttpRequest& r) { return handle_get_registry(r); });
  router.add("POST", "/v1/mcp/call", [this](const tx::net::HttpRequest& r) { return handle_post_call(r); });
  router.add("POST", "/v1/mcp/response", [this](const tx::net::HttpRequest& r) { return handle_post_response(r); });
  router.add("POST", "/v1/mcp/progress", [this](const tx::net::HttpRequest& r) { return handle_post_progress(r); });
  router.add("POST", "/v1/mcp/cancel", [this](const tx::net::HttpRequest& r) { return handle_post_cancel(r); });
  router.add("GET", "/v1/mcp/resource", [this](const tx::net::HttpRequest& r) { return handle_get_resource(r); });
}

void McpBroker::cancel_all_pending() {
  std::vector<std::shared_ptr<PendingCall>> to_cancel;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    to_cancel.reserve(pending_.size());
    for (auto& kv : pending_) {
      to_cancel.push_back(kv.second);
    }
  }
  for (auto& p : to_cancel) {
    std::lock_guard<std::mutex> lk(p->mutex);
    p->cancelled = true;
    p->cv.notify_all();
  }
}

tx::net::HttpResponse McpBroker::handle_put_registry(const tx::net::HttpRequest& req) {
  auto parsed = tx::json::parse(req.body);
  if (!parsed || !parsed.value().is_object()) {
    return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Invalid MCP registry JSON");
  }
  int64_t ver = 0;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    registry_ = parsed.value();
    if (auto* v = registry_->find("registryVersion"); v && v->is_number()) {
      registry_version_ = v->as_int(registry_version_ + 1);
    } else {
      registry_version_ += 1;
    }
    ver = registry_version_;
    last_registry_ms_ = tx::monotonic_ms();
  }

  tx::json::Value ev = tx::json::Value::object();
  ev["type"] = "mcp.registryChanged";
  ev["registryVersion"] = ver;
  events_.send_to_relays(ev);
  return tx::net::HttpResponse::json(200, tx::json::Value::object());
}

tx::net::HttpResponse McpBroker::handle_get_registry(const tx::net::HttpRequest& /*req*/) {
  std::lock_guard<std::mutex> lock(mutex_);
  if (!registry_) {
    return tx::net::HttpResponse::error(404, "NOT_FOUND", "No MCP registry registered");
  }
  return tx::net::HttpResponse::json(200, *registry_);
}

tx::net::HttpResponse McpBroker::handle_post_call(const tx::net::HttpRequest& req) {
  auto parsed = tx::json::parse(req.body);
  if (!parsed || !parsed.value().is_object()) {
    return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Invalid JSON body");
  }
  const auto& body = parsed.value();
  const std::string requested_id = body.find("callId") ? body.find("callId")->as_string_or("") : "";
  const std::string call_id = requested_id.empty() ? tx::generate_uuid_v4() : requested_id;
  const std::string tool = body.find("tool") ? body.find("tool")->as_string_or("") : "";
  const std::string relay_id = body.find("relayId") ? body.find("relayId")->as_string_or("") : "";
  const int wait_sec = std::clamp<int>(
      body.find("waitTimeoutSec") ? static_cast<int>(body.find("waitTimeoutSec")->as_int(110)) : 110, 1, 600);

  if (tool.empty()) {
    return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Missing tool name");
  }

  auto pending = std::make_shared<PendingCall>();
  pending->relay_id = relay_id;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    if (!registry_ || !events_.has_background_client()) {
      return tx::net::HttpResponse::error(503, "UNSUPPORTED", "Texther is not connected to Premiere Pro");
    }
    // M14: Never allow a caller to overwrite another in-flight relay callId
    if (pending_.find(call_id) != pending_.end()) {
      return tx::net::HttpResponse::error(409, "CONFLICT", "Duplicate in-flight MCP callId");
    }
    pending_[call_id] = pending;
  }

  tx::json::Value ev = tx::json::Value::object();
  ev["type"] = "mcp.request";
  ev["callId"] = call_id;
  ev["client"] = body.find("client") ? *body.find("client") : tx::json::Value::object();
  ev["tool"] = tool;
  ev["arguments"] = body.find("arguments") ? *body.find("arguments") : tx::json::Value::object();
  events_.send_to_background(ev);

  // Hold request open up to waitTimeoutSec + 5 s (MCP_INTEGRATION §3.2)
  tx::json::Value response;
  bool completed = false;
  bool cancelled = false;
  {
    std::unique_lock<std::mutex> lk(pending->mutex);
    pending->cv.wait_for(lk, std::chrono::seconds(wait_sec + 5), [&]() {
      return pending->completed || pending->cancelled;
    });
    completed = pending->completed;
    cancelled = pending->cancelled;
    response = pending->response_payload;
  }

  {
    std::lock_guard<std::mutex> lock(mutex_);
    pending_.erase(call_id);
  }

  if (cancelled) {
    return tx::net::HttpResponse::error(409, "CANCELLED", "MCP call cancelled");
  }
  if (!completed) {
    return tx::net::HttpResponse::error(504, "BUSY", "MCP call timed out waiting for background extension");
  }
  return tx::net::HttpResponse::json(200, response);
}

tx::net::HttpResponse McpBroker::handle_post_response(const tx::net::HttpRequest& req) {
  auto parsed = tx::json::parse(req.body);
  if (!parsed || !parsed.value().is_object()) {
    return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Invalid JSON body");
  }
  const std::string call_id = parsed.value().find("callId") ? parsed.value().find("callId")->as_string_or("") : "";
  if (call_id.empty()) return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Missing callId");

  std::shared_ptr<PendingCall> pending;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    auto it = pending_.find(call_id);
    if (it != pending_.end()) pending = it->second;
  }
  if (pending) {
    std::lock_guard<std::mutex> lk(pending->mutex);
    tx::json::Value payload = tx::json::Value::object();
    if (auto* r = parsed.value().find("result")) payload["result"] = *r;
    if (auto* e = parsed.value().find("error")) payload["error"] = *e;
    pending->response_payload = std::move(payload);
    pending->completed = true;
    pending->cv.notify_all();
  }
  return tx::net::HttpResponse::json(200, tx::json::Value::object());
}

tx::net::HttpResponse McpBroker::handle_post_progress(const tx::net::HttpRequest& req) {
  auto parsed = tx::json::parse(req.body);
  if (!parsed || !parsed.value().is_object()) {
    return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Invalid JSON body");
  }
  const std::string call_id = parsed.value().find("callId") ? parsed.value().find("callId")->as_string_or("") : "";
  if (call_id.empty()) return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Missing callId");

  std::string relay_id;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    auto it = pending_.find(call_id);
    if (it != pending_.end()) relay_id = it->second->relay_id;
  }

  tx::json::Value ev = tx::json::Value::object();
  ev["type"] = "mcp.progress";
  ev["callId"] = call_id;
  if (auto* p = parsed.value().find("progress")) ev["progress"] = *p;
  if (auto* t = parsed.value().find("total")) ev["total"] = *t;
  if (auto* m = parsed.value().find("message")) ev["message"] = *m;
  events_.send_to_relay_scope(relay_id, ev);
  return tx::net::HttpResponse::json(200, tx::json::Value::object());
}

tx::net::HttpResponse McpBroker::handle_post_cancel(const tx::net::HttpRequest& req) {
  auto parsed = tx::json::parse(req.body);
  if (!parsed || !parsed.value().is_object()) {
    return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Invalid JSON body");
  }
  const std::string call_id = parsed.value().find("callId") ? parsed.value().find("callId")->as_string_or("") : "";
  if (call_id.empty()) return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Missing callId");

  std::shared_ptr<PendingCall> pending;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    auto it = pending_.find(call_id);
    if (it != pending_.end()) pending = it->second;
  }
  if (pending) {
    std::lock_guard<std::mutex> lk(pending->mutex);
    pending->cancelled = true;
    pending->cv.notify_all();
  }

  tx::json::Value ev = tx::json::Value::object();
  ev["type"] = "mcp.cancel";
  ev["callId"] = call_id;
  events_.send_to_background(ev);
  return tx::net::HttpResponse::json(200, tx::json::Value::object());
}

tx::net::HttpResponse McpBroker::handle_get_resource(const tx::net::HttpRequest& req) {
  const std::string uri = req.query_param("uri");
  if (uri.empty()) return tx::net::HttpResponse::error(400, "BAD_REQUEST", "Missing uri query param");

  tx::json::Value call_body = tx::json::Value::object();
  call_body["callId"] = tx::generate_uuid_v4();
  call_body["tool"] = "__resources_read";
  tx::json::Value args = tx::json::Value::object();
  args["uri"] = uri;
  call_body["arguments"] = std::move(args);
  call_body["waitTimeoutSec"] = 15;

  tx::net::HttpRequest synthetic = req;
  synthetic.method = "POST";
  synthetic.path = "/v1/mcp/call";
  synthetic.body = tx::json::stringify(call_body);
  return handle_post_call(synthetic);
}

} // namespace tx::helper::api
