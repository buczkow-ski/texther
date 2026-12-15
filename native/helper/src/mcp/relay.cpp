// spec: NATIVE_STACK §9.5, MCP_INTEGRATION §3, §4.7, §7.2, PLAN Phase 20
#include "mcp/relay.hpp"

#include <algorithm>
#include <atomic>
#include <map>
#include <mutex>
#include <thread>
#include <vector>

#include "mcp/jsonrpc.hpp"
#include "mcp/stdio.hpp"
#include "mcp/versions.hpp"
#include "tx/base/fs.hpp"
#include "tx/base/json.hpp"
#include "tx/base/log.hpp"
#include "tx/base/strings.hpp"
#include "tx/base/thread_pool.hpp"
#include "tx/base/uuid.hpp"
#include "tx/net/socket.hpp"
#include "tx/platform/paths.hpp"
#include "tx/platform/process.hpp"

namespace tx::helper::mcp {

namespace {

constexpr const char* kMcpInstructions =
    "Texther controls Adobe Premiere Pro locally. Call texther_status first to inspect the active sequence, "
    "installed models, permissions, and uiLanguage, then reply to the user in their uiLanguage. "
    "Captions live in Caption Sets (shared with the Texther UI). All timeline times are seconds from sequence start. "
    "Always pass expectedRevision to edit_captions to prevent conflicts; on REVISION_CONFLICT re-read with get_caption_set.";

struct DaemonSession {
  uint16_t port = 0;
  std::string token;
};

Result<DaemonSession> read_verified_session(const std::filesystem::path& session_file, bool skip_owner_check) {
  std::error_code ec;
  if (!std::filesystem::is_regular_file(session_file, ec)) {
    return make_error("TEXTHER_NOT_RUNNING", "session.json not found");
  }
  if (!skip_owner_check) {
    auto owner_ok = tx::fs::is_owner_only(session_file);
    if (!owner_ok || !owner_ok.value()) {
      return make_error("FORBIDDEN", "Refusing to read session.json because it is not owner-only");
    }
  }
  auto txt = tx::fs::read_text(session_file);
  if (!txt) return make_error("TEXTHER_NOT_RUNNING", "Unable to read session.json");
  auto parsed = tx::json::parse(txt.value());
  if (!parsed || !parsed.value().is_object()) {
    return make_error("TEXTHER_NOT_RUNNING", "Malformed session.json");
  }
  const auto* p = parsed.value().find("port");
  const auto* t = parsed.value().find("token");
  if (!p || !t || !t->is_string() || p->as_int(0) <= 0) {
    return make_error("TEXTHER_NOT_RUNNING", "Incomplete session.json");
  }
  return DaemonSession{static_cast<uint16_t>(p->as_int(0)), t->as_string()};
}

tx::json::Value load_static_manifest(const RelayOptions& opts) {
  std::filesystem::path manifest_path;
  if (opts.static_manifest_override) {
    manifest_path = *opts.static_manifest_override;
  } else {
    manifest_path = tx::platform::resolve_extension_root(tx::platform::executable_dir()) / "mcp" / "tools.json";
  }
  if (auto txt = tx::fs::read_text(manifest_path)) {
    if (auto parsed = tx::json::parse(txt.value()); parsed && parsed.value().is_object()) {
      return parsed.value();
    }
  }
  tx::json::Value empty = tx::json::Value::object();
  empty["tools"] = tx::json::Value::array();
  empty["resources"] = tx::json::Value::array();
  empty["resourceTemplates"] = tx::json::Value::array();
  empty["prompts"] = tx::json::Value::array();
  return empty;
}

tx::json::Value make_tool_error_result(std::string_view code, std::string_view message, std::string_view hint) {
  tx::json::Value err = tx::json::Value::object();
  err["code"] = std::string(code);
  err["message"] = std::string(message);
  if (!hint.empty()) err["hint"] = std::string(hint);

  tx::json::Value sc = tx::json::Value::object();
  sc["error"] = err;

  tx::json::Value item = tx::json::Value::object();
  item["type"] = "text";
  item["text"] = tx::json::stringify(sc);

  tx::json::Value content = tx::json::Value::array();
  content.as_array().push_back(std::move(item));

  tx::json::Value res = tx::json::Value::object();
  res["isError"] = true;
  res["content"] = std::move(content);
  res["structuredContent"] = std::move(sc);
  return res;
}

std::string url_encode_query(std::string_view s) {
  static constexpr char kHex[] = "0123456789ABCDEF";
  std::string out;
  out.reserve(s.size() * 3);
  for (unsigned char c : s) {
    const bool unreserved = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') ||
                            (c >= '0' && c <= '9') || c == '-' || c == '_' || c == '.' || c == '~';
    if (unreserved) {
      out.push_back(static_cast<char>(c));
    } else {
      out.push_back('%');
      out.push_back(kHex[(c >> 4) & 0x0F]);
      out.push_back(kHex[c & 0x0F]);
    }
  }
  return out;
}

std::string helper_version() {
#ifdef TEXTHER_VERSION
  return TEXTHER_VERSION;
#else
  return "0.1.0";
#endif
}

} // namespace

int run_mcp_relay(const RelayOptions& opts, std::istream& in, std::ostream& out) {
  const auto paths = tx::platform::resolve_app_paths(opts.data_dir);
  tx::log::Config lcfg;
  lcfg.level = tx::log::parse_level(opts.log_level);
  lcfg.logs_dir = paths.logs_dir;
  lcfg.file_prefix = "mcp";
  lcfg.log_to_stderr = true; // stdout is strictly reserved for JSON-RPC (NATIVE_STACK §9.4)
  tx::log::init(lcfg);

  const auto session_file = paths.run_dir / "session.json";
  const std::string relay_id = tx::generate_uuid_v4();
  StdioWriter writer(out);

  std::mutex state_mutex;
  std::string client_name = opts.client_name_override.empty() ? "mcp-client" : opts.client_name_override;
  std::string client_version;
  // Map JSON-RPC request id (stringified) -> active daemon callId
  std::map<std::string, std::string> inflight_calls;

  auto fetch_registry = [&]() -> tx::json::Value {
    auto sess = read_verified_session(session_file, opts.skip_owner_check);
    if (sess) {
      auto resp = tx::net::local_http_request(sess.value().port, "GET", "/v1/mcp/registry", sess.value().token, {}, 5000);
      if (resp && resp.value().status == 200) {
        if (auto parsed = tx::json::parse(resp.value().body); parsed && parsed.value().is_object()) {
          return parsed.value();
        }
      }
    }
    return load_static_manifest(opts);
  };

  auto send_cancel_to_daemon = [&](const std::string& call_id) {
    auto sess = read_verified_session(session_file, opts.skip_owner_check);
    if (!sess) return;
    tx::json::Value body = tx::json::Value::object();
    body["callId"] = call_id;
    (void)tx::net::local_http_request(sess.value().port, "POST", "/v1/mcp/cancel", sess.value().token,
                                      tx::json::stringify(body), 3000);
  };

  // Max 8 concurrent in-flight requests (NATIVE_STACK §9.5)
  tx::ThreadPool pool(8);

  while (true) {
    auto read = read_stdio_line(in, kMaxStdioLineBytes);
    if (read.status == LineReadStatus::Eof) break;
    if (read.status == LineReadStatus::TooLarge) {
      writer.write_json_line(make_jsonrpc_error(tx::json::Value(nullptr), kErrParseError,
                                                "Frame exceeds maximum allowed size"));
      continue;
    }
    if (tx::trim_ascii(read.line).empty()) continue;

    auto parsed = parse_jsonrpc_message(read.line);
    if (!parsed.ok) {
      writer.write_json_line(make_jsonrpc_error(parsed.error_id, parsed.error_code, parsed.error_message));
      continue;
    }

    auto msg = std::move(parsed.message);
    if (msg.method == "notifications/initialized") {
      continue;
    }
    if (msg.method == "notifications/cancelled") {
      if (const auto* req_id = msg.params.find("requestId")) {
        const std::string key = tx::json::stringify(*req_id);
        std::string call_id;
        {
          std::lock_guard<std::mutex> lock(state_mutex);
          auto it = inflight_calls.find(key);
          if (it != inflight_calls.end()) call_id = it->second;
        }
        if (!call_id.empty()) send_cancel_to_daemon(call_id);
      }
      continue;
    }
    if (msg.is_notification) continue;

    pool.submit([&, msg = std::move(msg)]() {
      if (msg.method == "initialize") {
        std::string req_ver;
        if (const auto* pv = msg.params.find("protocolVersion"); pv && pv->is_string()) {
          req_ver = pv->as_string();
        }
        if (const auto* ci = msg.params.find("clientInfo"); ci && ci->is_object()) {
          std::lock_guard<std::mutex> lock(state_mutex);
          if (opts.client_name_override.empty()) {
            if (auto* n = ci->find("name"); n && n->is_string() && !n->as_string().empty()) {
              client_name = n->as_string();
            }
          }
          if (auto* v = ci->find("version"); v && v->is_string()) client_version = v->as_string();
        }

        tx::json::Value caps = tx::json::Value::object();
        tx::json::Value tools_cap = tx::json::Value::object();
        tools_cap["listChanged"] = true;
        caps["tools"] = std::move(tools_cap);
        tx::json::Value res_cap = tx::json::Value::object();
        res_cap["listChanged"] = true;
        caps["resources"] = std::move(res_cap);
        tx::json::Value prompts_cap = tx::json::Value::object();
        prompts_cap["listChanged"] = false;
        caps["prompts"] = std::move(prompts_cap);
        caps["logging"] = tx::json::Value::object();

        tx::json::Value info = tx::json::Value::object();
        info["name"] = "texther";
        info["title"] = "Texther for Premiere Pro";
        info["version"] = helper_version();

        tx::json::Value result = tx::json::Value::object();
        result["protocolVersion"] = negotiate_protocol_version(req_ver);
        result["capabilities"] = std::move(caps);
        result["serverInfo"] = std::move(info);
        result["instructions"] = kMcpInstructions;
        writer.write_json_line(make_jsonrpc_result(msg.id, std::move(result)));
        return;
      }

      if (msg.method == "ping") {
        writer.write_json_line(make_jsonrpc_result(msg.id, tx::json::Value::object()));
        return;
      }

      if (msg.method == "logging/setLevel") {
        if (const auto* lvl = msg.params.find("level"); lvl && lvl->is_string()) {
          tx::log::set_level(tx::log::parse_level(lvl->as_string()));
        }
        writer.write_json_line(make_jsonrpc_result(msg.id, tx::json::Value::object()));
        return;
      }

      if (msg.method == "tools/list") {
        const auto reg = fetch_registry();
        tx::json::Value res = tx::json::Value::object();
        res["tools"] = reg.find("tools") ? *reg.find("tools") : tx::json::Value::array();
        writer.write_json_line(make_jsonrpc_result(msg.id, std::move(res)));
        return;
      }

      if (msg.method == "resources/list") {
        const auto reg = fetch_registry();
        tx::json::Value res = tx::json::Value::object();
        res["resources"] = reg.find("resources") ? *reg.find("resources") : tx::json::Value::array();
        writer.write_json_line(make_jsonrpc_result(msg.id, std::move(res)));
        return;
      }

      if (msg.method == "resources/templates/list") {
        const auto reg = fetch_registry();
        tx::json::Value res = tx::json::Value::object();
        res["resourceTemplates"] =
            reg.find("resourceTemplates") ? *reg.find("resourceTemplates") : tx::json::Value::array();
        writer.write_json_line(make_jsonrpc_result(msg.id, std::move(res)));
        return;
      }

      if (msg.method == "prompts/list") {
        const auto reg = fetch_registry();
        tx::json::Value res = tx::json::Value::object();
        res["prompts"] = reg.find("prompts") ? *reg.find("prompts") : tx::json::Value::array();
        writer.write_json_line(make_jsonrpc_result(msg.id, std::move(res)));
        return;
      }

      if (msg.method == "prompts/get") {
        const std::string name = msg.params.find("name") ? msg.params.find("name")->as_string_or("") : "";
        if (name.empty()) {
          writer.write_json_line(make_jsonrpc_error(msg.id, kErrInvalidParams, "Missing prompt name"));
          return;
        }
        const auto reg = fetch_registry();
        if (const auto* prompts = reg.find("prompts"); prompts && prompts->is_array()) {
          for (const auto& p : prompts->as_array()) {
            if (p.is_object() && p.find("name") && p.find("name")->as_string_or("") == name) {
              tx::json::Value m = tx::json::Value::object();
              m["role"] = "user";
              tx::json::Value c = tx::json::Value::object();
              c["type"] = "text";
              c["text"] = p.find("description") ? p.find("description")->as_string_or("") : name;
              m["content"] = std::move(c);
              tx::json::Value msgs = tx::json::Value::array();
              msgs.as_array().push_back(std::move(m));
              tx::json::Value res = tx::json::Value::object();
              res["description"] = p.find("description") ? p.find("description")->as_string_or("") : "";
              res["messages"] = std::move(msgs);
              writer.write_json_line(make_jsonrpc_result(msg.id, std::move(res)));
              return;
            }
          }
        }
        writer.write_json_line(make_jsonrpc_error(msg.id, kErrInvalidParams, "Unknown prompt: " + name));
        return;
      }

      if (msg.method == "resources/read") {
        const std::string uri = msg.params.find("uri") ? msg.params.find("uri")->as_string_or("") : "";
        if (uri.empty()) {
          writer.write_json_line(make_jsonrpc_error(msg.id, kErrInvalidParams, "Missing resource uri"));
          return;
        }
        auto sess = read_verified_session(session_file, opts.skip_owner_check);
        if (!sess) {
          writer.write_json_line(make_jsonrpc_error(msg.id, kErrInternalError,
                                                    "Premiere Pro with Texther is not running"));
          return;
        }
        auto resp = tx::net::local_http_request(sess.value().port, "GET",
                                                "/v1/mcp/resource?uri=" + url_encode_query(uri),
                                                sess.value().token, {}, 20000);
        if (!resp || resp.value().status != 200) {
          writer.write_json_line(make_jsonrpc_error(msg.id, kErrInternalError, "Failed to read resource"));
          return;
        }
        auto body = tx::json::parse(resp.value().body);
        if (body && body.value().is_object() && body.value().find("result")) {
          writer.write_json_line(make_jsonrpc_result(msg.id, *body.value().find("result")));
        } else {
          writer.write_json_line(make_jsonrpc_result(msg.id, body ? body.value() : tx::json::Value::object()));
        }
        return;
      }

      if (msg.method == "tools/call") {
        const std::string tool = msg.params.find("name") ? msg.params.find("name")->as_string_or("") : "";
        if (tool.empty()) {
          writer.write_json_line(make_jsonrpc_error(msg.id, kErrInvalidParams, "Missing tool name"));
          return;
        }
        auto sess = read_verified_session(session_file, opts.skip_owner_check);
        if (!sess) {
          const std::string code = sess.error().code == "FORBIDDEN" ? "PERMISSION_DENIED" : "TEXTHER_NOT_RUNNING";
          writer.write_json_line(make_jsonrpc_result(
              msg.id,
              make_tool_error_result(
                  code,
                  "Premiere Pro with Texther is not running. Open Premiere Pro (the Texther panel or background extension starts automatically).",
                  "Launch Adobe Premiere Pro and enable Settings -> AI & MCP -> Allow MCP clients.")));
          return;
        }

        const std::string call_id = tx::generate_uuid_v4();
        const std::string req_key = tx::json::stringify(msg.id);
        std::string cname, cver;
        {
          std::lock_guard<std::mutex> lock(state_mutex);
          inflight_calls[req_key] = call_id;
          cname = client_name;
          cver = client_version;
        }

        const tx::json::Value args =
            msg.params.find("arguments") ? *msg.params.find("arguments") : tx::json::Value::object();
        const int raw_wait_sec = (args.is_object() && args.find("waitTimeoutSec"))
                                     ? static_cast<int>(args.find("waitTimeoutSec")->as_int(110))
                                     : 110;
        const int wait_sec = std::clamp(raw_wait_sec, 1, 600);

        tx::json::Value client_obj = tx::json::Value::object();
        client_obj["name"] = cname;
        if (!cver.empty()) client_obj["version"] = cver;

        tx::json::Value payload = tx::json::Value::object();
        payload["callId"] = call_id;
        payload["relayId"] = relay_id;
        payload["client"] = std::move(client_obj);
        payload["tool"] = tool;
        payload["arguments"] = args;
        payload["waitTimeoutSec"] = wait_sec;

        auto resp = tx::net::local_http_request(sess.value().port, "POST", "/v1/mcp/call", sess.value().token,
                                                tx::json::stringify(payload), (wait_sec + 10) * 1000);

        {
          std::lock_guard<std::mutex> lock(state_mutex);
          inflight_calls.erase(req_key);
        }

        if (!resp) {
          writer.write_json_line(make_jsonrpc_result(
              msg.id,
              make_tool_error_result(
                  "TEXTHER_NOT_RUNNING",
                  "Premiere Pro with Texther is not running. Open Premiere Pro (the Texther panel or background extension starts automatically).",
                  "Open Premiere Pro and retry.")));
          return;
        }

        if (resp.value().status != 200) {
          std::string code = "INTERNAL";
          std::string message = "Texther daemon returned status " + std::to_string(resp.value().status);
          if (auto err_j = tx::json::parse(resp.value().body); err_j && err_j.value().is_object()) {
            if (const auto* e = err_j.value().find("error"); e && e->is_object()) {
              if (auto* c = e->find("code")) code = c->as_string_or(code);
              if (auto* m = e->find("message")) message = m->as_string_or(message);
            }
          }
          if (code == "UNSUPPORTED") code = "TEXTHER_NOT_RUNNING";
          writer.write_json_line(make_jsonrpc_result(msg.id, make_tool_error_result(code, message, "")));
          return;
        }

        auto parsed_resp = tx::json::parse(resp.value().body);
        if (parsed_resp && parsed_resp.value().is_object()) {
          if (const auto* r = parsed_resp.value().find("result")) {
            writer.write_json_line(make_jsonrpc_result(msg.id, *r));
            return;
          }
          if (const auto* e = parsed_resp.value().find("error"); e && e->is_object()) {
            const std::string code = e->find("code") ? e->find("code")->as_string_or("INTERNAL") : "INTERNAL";
            const std::string message = e->find("message") ? e->find("message")->as_string_or("Tool error") : "Tool error";
            const std::string hint = e->find("hint") ? e->find("hint")->as_string_or("") : "";
            writer.write_json_line(make_jsonrpc_result(msg.id, make_tool_error_result(code, message, hint)));
            return;
          }
        }
        writer.write_json_line(make_jsonrpc_result(msg.id, tx::json::Value::object()));
        return;
      }

      writer.write_json_line(make_jsonrpc_error(msg.id, kErrMethodNotFound, "Method not found: " + msg.method));
    });
  }

  // EOF on stdin -> cancel all in-flight calls and exit 0 (NATIVE_STACK §9.5)
  std::vector<std::string> to_cancel;
  {
    std::lock_guard<std::mutex> lock(state_mutex);
    for (const auto& [_, cid] : inflight_calls) to_cancel.push_back(cid);
  }
  for (const auto& cid : to_cancel) send_cancel_to_daemon(cid);
  pool.shutdown();
  return 0;
}

} // namespace tx::helper::mcp
