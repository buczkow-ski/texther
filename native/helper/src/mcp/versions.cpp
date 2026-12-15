// spec: MCP_INTEGRATION §3.1, PLAN Phase 20
#include "mcp/versions.hpp"

namespace tx::helper::mcp {

bool is_supported_protocol_version(std::string_view version) {
  for (const auto v : kSupportedProtocolVersions) {
    if (v == version) return true;
  }
  return false;
}

std::string negotiate_protocol_version(std::string_view client_version) {
  if (!client_version.empty() && is_supported_protocol_version(client_version)) {
    return std::string(client_version);
  }
  return std::string(kLatestProtocolVersion);
}

} // namespace tx::helper::mcp
