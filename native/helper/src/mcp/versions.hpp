// spec: MCP_INTEGRATION §3.1, PLAN Phase 20 (Must match src/core/mcp/versions.ts)
#pragma once

#include <array>
#include <string>
#include <string_view>

namespace tx::helper::mcp {

constexpr std::array<std::string_view, 2> kSupportedProtocolVersions = {
    "2025-06-18",
    "2025-03-26",
};

constexpr std::string_view kLatestProtocolVersion = kSupportedProtocolVersions[0];

bool is_supported_protocol_version(std::string_view version);
std::string negotiate_protocol_version(std::string_view client_version);

} // namespace tx::helper::mcp
