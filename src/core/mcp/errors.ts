// spec: MCP_INTEGRATION §3.1, PLAN Phase 19

export const MCP_TOOL_ERROR_CODES = [
  'NOT_ENABLED',
  'NOT_APPROVED',
  'PERMISSION_DENIED',
  'USER_DECLINED',
  'TEXTHER_NOT_RUNNING',
  'NO_PROJECT',
  'NO_SEQUENCE',
  'NO_TRANSCRIPT',
  'NOT_FOUND',
  'REVISION_CONFLICT',
  'INVALID_OP',
  'PATH_NOT_ALLOWED',
  'CAPABILITY_UNSUPPORTED',
  'HELPER_REQUIRED',
  'MODEL_MISSING',
  'BUSY',
  'CANCELLED',
  'INTERNAL',
] as const;

export type McpToolErrorCode = (typeof MCP_TOOL_ERROR_CODES)[number];

export interface McpToolErrorPayload {
  readonly code: McpToolErrorCode;
  readonly message: string;
  readonly hint?: string;
  readonly details?: Record<string, unknown>;
}

export interface McpToolErrorResult {
  readonly isError: true;
  readonly content: readonly [{ readonly type: 'text'; readonly text: string }];
  readonly structuredContent: { readonly error: McpToolErrorPayload };
}

export const DEFAULT_MCP_ERROR_HINTS: Readonly<Record<McpToolErrorCode, string>> = {
  NOT_ENABLED: 'Enable MCP clients in Texther Settings -> AI & MCP.',
  NOT_APPROVED: 'Approve this MCP client in the Texther panel inside Premiere Pro.',
  PERMISSION_DENIED: 'Raise the MCP permission level in Texther Settings -> AI & MCP.',
  USER_DECLINED: 'The user declined this operation in Premiere Pro.',
  TEXTHER_NOT_RUNNING: 'Open Adobe Premiere Pro so the Texther extension can connect.',
  NO_PROJECT: 'Open a Premiere Pro project first.',
  NO_SEQUENCE: 'Open or activate a sequence in Premiere Pro first.',
  NO_TRANSCRIPT: 'Call transcribe first to generate a transcript for this sequence.',
  NOT_FOUND: 'Verify the requested identifier using the corresponding list_* tool.',
  REVISION_CONFLICT: 'Re-read the caption set with get_caption_set and retry with the new revision.',
  INVALID_OP: 'Check the CaptionOp parameters and segment IDs against the current caption set.',
  PATH_NOT_ALLOWED: 'Use a path inside the project folder or Texther Media directory.',
  CAPABILITY_UNSUPPORTED: 'This Premiere Pro build does not expose the required scripting capability.',
  HELPER_REQUIRED: 'Start TextherHelper from Texther Settings -> Helper.',
  MODEL_MISSING: 'Download the required speech model in Texther Settings -> Models.',
  BUSY: 'Wait for the current operation to finish or poll get_job.',
  CANCELLED: 'The operation was cancelled by the client or user.',
  INTERNAL: 'Check Texther logs for diagnostic details.',
};

export function isMcpToolErrorCode(value: string): value is McpToolErrorCode {
  return (MCP_TOOL_ERROR_CODES as readonly string[]).includes(value);
}

/**
 * Constructs a standardized MCP tool-level error response carrying both compact JSON text content
 * and structuredContent.error matching MCP_INTEGRATION §3.1.
 */
export function mcpToolError(
  code: McpToolErrorCode,
  message: string,
  hint?: string,
  details?: Record<string, unknown>,
): McpToolErrorResult {
  const resolvedHint = hint ?? DEFAULT_MCP_ERROR_HINTS[code];
  const errorPayload: McpToolErrorPayload = {
    code,
    message,
    hint: resolvedHint,
    ...(details !== undefined ? { details } : {}),
  };
  const structuredContent = { error: errorPayload };
  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
    structuredContent,
  };
}
