// spec: NATIVE_STACK §9.5, MCP_INTEGRATION §3, §4.7, §7.2, PLAN Phase 20
#pragma once

#include <filesystem>
#include <istream>
#include <optional>
#include <ostream>
#include <string>

namespace tx::helper::mcp {

struct RelayOptions {
  std::optional<std::filesystem::path> data_dir;
  std::string log_level = "warn";
  std::string client_name_override;
  std::optional<std::filesystem::path> static_manifest_override;
  bool skip_owner_check = false; // only for synthetic tests on platforms without ACLs
};

// Runs the MCP stdio JSON-RPC 2.0 relay loop until EOF on `in`.
// Never writes non-JSON-RPC output to `out`; all logs go to stderr + mcp-YYYYMMDD.log.
int run_mcp_relay(const RelayOptions& opts, std::istream& in, std::ostream& out);

} // namespace tx::helper::mcp
