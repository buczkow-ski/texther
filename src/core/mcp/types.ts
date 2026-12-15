// spec: MCP_INTEGRATION §4.3, §5 (Shared pure MCP types & ID validation — zero UI/bridge deps)

export const SAFE_ID_PATTERN = '^[A-Za-z0-9_-]{1,64}$';
const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function isSafeId(value: string): boolean {
  return SAFE_ID_RE.test(value);
}

export interface McpActivityEntry {
  id: string;
  timestamp: string;
  clientName: string;
  tool: string;
  argSummary?: string;
  summary: string;
  ok: boolean;
  undoable?: boolean;
}

export interface CommandPermissionSpec {
  readonly id: string;
  readonly title: string;
  readonly category: string;
  readonly permission: 'edit' | 'full';
  readonly destructive: boolean;
}

export const MCP_KNOWN_COMMANDS: readonly CommandPermissionSpec[] = [
  { id: 'texther.transcribe', title: 'Transcribe Sequence', category: 'texther', permission: 'edit', destructive: false },
  { id: 'texther.reels', title: 'Reels Captions', category: 'texther', permission: 'edit', destructive: false },
  { id: 'texther.cutSilence', title: 'Cut Silence', category: 'texther', permission: 'full', destructive: true },
  { id: 'texther.autoCensor', title: 'Auto Censor', category: 'texther', permission: 'full', destructive: true },
  { id: 'texther.pasteImage', title: 'Paste Image', category: 'texther', permission: 'edit', destructive: false },
  { id: 'texther.scanner', title: 'Scan Timeline', category: 'texther', permission: 'edit', destructive: false },
  { id: 'texther.zoom', title: 'Apply Zoom', category: 'texther', permission: 'edit', destructive: false },
  { id: 'texther.ease', title: 'Ease Keyframes', category: 'texther', permission: 'edit', destructive: false },
  { id: 'texther.ramp', title: 'Speed Ramping', category: 'texther', permission: 'edit', destructive: false },
  { id: 'texther.anchor', title: 'Anchor Control', category: 'texther', permission: 'edit', destructive: false },
  { id: 'texther.transfer', title: 'Motion to Transform', category: 'texther', permission: 'edit', destructive: false },
] as const;

export const MCP_KNOWN_COMMANDS_BY_ID: ReadonlyMap<string, CommandPermissionSpec> = new Map(
  MCP_KNOWN_COMMANDS.map((c) => [c.id, c]),
);
