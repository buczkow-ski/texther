// spec: NATIVE_STACK §9.5, MCP_INTEGRATION §3.1, PLAN Phase 20 (JSON-RPC 2.0)
#pragma once

#include <optional>
#include <string>
#include <string_view>

#include "tx/base/json.hpp"

namespace tx::helper::mcp {

constexpr int kErrParseError = -32700;
constexpr int kErrInvalidRequest = -32600;
constexpr int kErrMethodNotFound = -32601;
constexpr int kErrInvalidParams = -32602;
constexpr int kErrInternalError = -32603;

struct JsonRpcMessage {
  bool is_notification = false;
  tx::json::Value id; // null if notification
  std::string method;
  tx::json::Value params;
};

struct JsonRpcParseOutcome {
  bool ok = false;
  int error_code = kErrParseError;
  std::string error_message;
  tx::json::Value error_id;
  JsonRpcMessage message;
};

JsonRpcParseOutcome parse_jsonrpc_message(std::string_view line);
tx::json::Value make_jsonrpc_result(const tx::json::Value& id, tx::json::Value result);
tx::json::Value make_jsonrpc_error(const tx::json::Value& id, int code, std::string_view message);
tx::json::Value make_jsonrpc_notification(std::string_view method, tx::json::Value params);

} // namespace tx::helper::mcp
