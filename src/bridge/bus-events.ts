// spec: ARCHITECTURE §2.1, FEATURES §P.4, §P.5
import { type McpActivityEntry } from '../core/mcp/types';
import { type AnimatorTab, type CommandSource, type TabId, type ToolId } from '../core/model/ids';
import { type HelperStatus } from './helper-api';
import { type HelperEvent } from './helper-types';

export interface BusyState {
  active: boolean;
  label: string;
  progress?: number;
  cancellable: boolean;
  jobId?: string;
  owner: ToolId | 'mcp' | 'system';
  stage?: string;
  etaMs?: number;
  clientTitle?: string;
  error?: boolean;
}

export interface ToastAction {
  label: string;
  commandId?: string;
  run?: () => void;
}

export interface ToastSpec {
  kind: 'info' | 'success' | 'warning' | 'error';
  title: string;
  body?: string;
  detail?: string;
  actions?: ToastAction[];
  durationMs?: number;
}

export interface BusEvents {
  'com.texther.helper.status': HelperStatus;
  'com.texther.helper.event': HelperEvent;
  'com.texther.searchbar.open': { query?: string };
  'com.texther.panel.selectTab': { tab: TabId };
  'com.texther.command.run': {
    commandId: string;
    args?: Record<string, unknown>;
    source: CommandSource;
  };
  'com.texther.macro.run': { macroId: string; source: CommandSource };
  'com.texther.animator.open': { tab: AnimatorTab };
  'com.texther.settings.changed': { keys: string[] };
  'com.texther.library.changed': { scope: 'favorites' | 'user' };
  'com.texther.captionset.changed': { captionSetId: string; revision: number; byClient?: string };
  'com.texther.busy': BusyState;
  'com.texther.toast': ToastSpec;
  'com.texther.mcp.approval.request': {
    requestId: string;
    clientName: string;
    clientVersion?: string;
    toolName: string;
    permissionLevel: 'read' | 'edit' | 'full';
  };
  'com.texther.mcp.approval.result': {
    requestId: string;
    decision: 'deny' | 'allow-session' | 'allow-always';
  };
  'com.texther.mcp.destructive.request': {
    requestId: string;
    clientName: string;
    toolName: string;
    summary: string;
  };
  'com.texther.mcp.destructive.result': {
    requestId: string;
    confirmed: boolean;
  };
  'com.texther.mcp.activity.changed': { entries: McpActivityEntry[] };
  'com.texther.mcp.clients.changed': { clients: string[] };
  'com.texther.mcp.undo': { entryId: string };
  'com.texther.mcp.revoke': { clientName: string };
}

export type BusEventType = keyof BusEvents;

export interface EventBus {
  emit<T extends BusEventType>(type: T, payload: BusEvents[T]): void;
  on<T extends BusEventType>(type: T, handler: (payload: BusEvents[T]) => void): () => void;
}
