// spec: MCP_INTEGRATION §3.1, PLAN Phase 19

export const MCP_SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26'] as const;

export type McpProtocolVersion = (typeof MCP_SUPPORTED_VERSIONS)[number];

export const MCP_LATEST_VERSION: McpProtocolVersion = MCP_SUPPORTED_VERSIONS[0];

export function isSupportedProtocolVersion(version: string): version is McpProtocolVersion {
  return (MCP_SUPPORTED_VERSIONS as readonly string[]).includes(version);
}

/**
 * MCP version negotiation (MCP_INTEGRATION §3.1):
 * Echo the client's version if supported, otherwise return Texther's latest supported version.
 */
export function negotiateProtocolVersion(clientVersion: string | undefined): McpProtocolVersion {
  if (clientVersion !== undefined && isSupportedProtocolVersion(clientVersion)) {
    return clientVersion;
  }
  return MCP_LATEST_VERSION;
}
