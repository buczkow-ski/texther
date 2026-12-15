// spec: NATIVE_STACK §9.5, MCP_INTEGRATION §3.1, PLAN Phase 20
#include "mcp/jsonrpc.hpp"

namespace tx::helper::mcp {

JsonRpcParseOutcome parse_jsonrpc_message(std::string_view line) {
  JsonRpcParseOutcome out;
  auto parsed = tx::json::parse(line);
  if (!parsed) {
    out.ok = false;
    out.error_code = kErrParseError;
    out.error_message = "Parse error: " + parsed.error().message;
    return out;
  }
  const auto& root = parsed.value();
  if (!root.is_object()) {
    out.ok = false;
    out.error_code = kErrInvalidRequest;
    out.error_message = "Invalid Request: expected JSON object";
    return out;
  }

  const auto* id_v = root.find("id");
  if (id_v) out.error_id = *id_v;

  const auto* ver = root.find("jsonrpc");
  if (!ver || !ver->is_string() || ver->as_string() != "2.0") {
    out.ok = false;
    out.error_code = kErrInvalidRequest;
    out.error_message = "Invalid Request: jsonrpc must be '2.0'";
    return out;
  }

  const auto* meth = root.find("method");
  if (!meth || !meth->is_string() || meth->as_string().empty()) {
    out.ok = false;
    out.error_code = kErrInvalidRequest;
    out.error_message = "Invalid Request: missing method string";
    return out;
  }

  if (id_v && !(id_v->is_string() || id_v->is_number() || id_v->is_null())) {
    out.ok = false;
    out.error_code = kErrInvalidRequest;
    out.error_message = "Invalid Request: id must be string, number, or null";
    return out;
  }

  out.ok = true;
  out.message.is_notification = (id_v == nullptr);
  out.message.id = id_v ? *id_v : tx::json::Value(nullptr);
  out.message.method = meth->as_string();
  if (const auto* params = root.find("params")) {
    out.message.params = *params;
  } else {
    out.message.params = tx::json::Value::object();
  }
  return out;
}

tx::json::Value make_jsonrpc_result(const tx::json::Value& id, tx::json::Value result) {
  tx::json::Value o = tx::json::Value::object();
  o["jsonrpc"] = "2.0";
  o["id"] = id;
  o["result"] = std::move(result);
  return o;
}

tx::json::Value make_jsonrpc_error(const tx::json::Value& id, int code, std::string_view message) {
  tx::json::Value err = tx::json::Value::object();
  err["code"] = code;
  err["message"] = std::string(message);
  tx::json::Value o = tx::json::Value::object();
  o["jsonrpc"] = "2.0";
  o["id"] = id;
  o["error"] = std::move(err);
  return o;
}

tx::json::Value make_jsonrpc_notification(std::string_view method, tx::json::Value params) {
  tx::json::Value o = tx::json::Value::object();
  o["jsonrpc"] = "2.0";
  o["method"] = std::string(method);
  o["params"] = std::move(params);
  return o;
}

} // namespace tx::helper::mcp
