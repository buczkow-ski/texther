// spec: MCP_INTEGRATION §3, §4, §5 (Hardened central MCP router: __resources_read, persistent approval/activity, refcounted busy, job progress$, cancellation)
import { type EventBus } from '../../bridge/bus-events';
import { type HelperApi } from '../../bridge/helper-api';
import { type HostClient } from '../../bridge/host-api';
import { type SettingsStore } from '../../bridge/storage/settings-store';
import { type AppPaths, type FileSystem, type KvFileStore } from '../../bridge/storage/types';
import { exportCaptionSet } from '../../core/captionset/io';
import { mcpToolError } from '../../core/mcp/errors';
import {
  getMcpTool,
  resolveEffectiveToolPermission,
  type McpPermissionLevel,
} from '../../core/mcp/tools';
import { isSafeId, MCP_KNOWN_COMMANDS } from '../../core/mcp/types';
import { formatValidationErrors, validateToolInput } from '../../core/mcp/validate';
import { createId } from '../../core/util/ids';
import { createMcpActivityLog, type McpActivityLog } from './activity-log';
import {
  createMcpApprovalManager,
  type ApprovalOutcome,
  type McpApprovalManager,
} from './approval';
import { createCaptionService, type CaptionService } from './captions-service';
import { handleCaptionsTool } from './handlers/captions';
import { handleReadTool, type McpJobState, type McpToolResult } from './handlers/read';
import { handleTimelineTool } from './handlers/timeline';

export interface McpIncomingCall {
  callId: string;
  client: { name: string; version?: string };
  tool: string;
  arguments: unknown;
}

export interface McpRouterOptions {
  host: HostClient;
  helper: HelperApi;
  store: KvFileStore;
  settings: SettingsStore;
  fs: FileSystem;
  paths: AppPaths;
  bus: EventBus;
  platform?: 'win' | 'mac';
  hostUiLocale?: string;
  captions?: CaptionService;
  runKnownCommand?: (commandId: string, args: Record<string, unknown>) => Promise<{ ok: boolean; detail: string }>;
  promptApproval: (req: {
    clientName: string;
    clientVersion?: string;
    toolName: string;
    permissionLevel: McpPermissionLevel;
  }) => Promise<ApprovalOutcome>;
  promptDestructive: (req: {
    clientName: string;
    toolName: string;
    summary: string;
  }) => Promise<boolean>;
}

export interface McpRouter {
  init(): Promise<void>;
  handleCall(call: McpIncomingCall): Promise<McpToolResult>;
  cancelCall(callId: string): boolean;
  approval: McpApprovalManager;
  activityLog: McpActivityLog;
  captions: CaptionService;
  getJob(jobId: string): McpJobState | undefined;
}

const PERM_RANK: Record<McpPermissionLevel, number> = {
  read: 0,
  edit: 1,
  full: 2,
};

const MAX_JOBS = 32;

function formatSecondsTag(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(2).padStart(5, '0')}`;
}

function safeDecodeSegment(seg: string): string | null {
  try {
    return decodeURIComponent(seg);
  } catch {
    return null;
  }
}

function makeResourceResult(uri: string, mimeType: string, text: string): McpToolResult {
  const contents = [{ uri, mimeType, text }];
  return {
    contents,
    content: [{ type: 'text', text }],
    structuredContent: { contents },
  } as McpToolResult;
}

export function createMcpRouter(opts: McpRouterOptions): McpRouter {
  const approval = createMcpApprovalManager(opts.store);
  const activityLog = createMcpActivityLog(opts.store, 500);
  const captions =
    opts.captions ??
    createCaptionService({
      store: opts.store,
      host: opts.host,
      fs: opts.fs,
      paths: opts.paths,
      bus: opts.bus,
    });
  const jobs = new Map<string, McpJobState>();
  const activeControllers = new Map<string, AbortController>();
  const activeBusyCalls: { callId: string; label: string; clientTitle: string }[] = [];
  let initialized = false;

  const init = async (): Promise<void> => {
    if (initialized) return;
    await Promise.all([approval.load(), activityLog.load()]);
    initialized = true;
  };

  const evictOldJobs = (): void => {
    while (jobs.size > MAX_JOBS) {
      let oldestKey: string | undefined;
      for (const [k, v] of jobs.entries()) {
        if (v.status !== 'running' && v.status !== 'queued') {
          oldestKey = k;
          break;
        }
      }
      if (!oldestKey) break;
      jobs.delete(oldestKey);
    }
  };

  const emitGovernanceState = (): void => {
    opts.bus.emit('com.texther.mcp.activity.changed', { entries: activityLog.list() });
    opts.bus.emit('com.texther.mcp.clients.changed', { clients: approval.listApproved() });
  };

  const pushBusy = (callId: string, label: string, clientTitle: string): void => {
    activeBusyCalls.push({ callId, label, clientTitle });
    opts.bus.emit('com.texther.busy', {
      active: true,
      label,
      cancellable: true,
      owner: 'mcp',
      clientTitle,
    });
  };

  const popBusy = (callId: string): void => {
    const idx = activeBusyCalls.findIndex((b) => b.callId === callId);
    if (idx !== -1) activeBusyCalls.splice(idx, 1);
    const remaining = activeBusyCalls[activeBusyCalls.length - 1];
    if (remaining) {
      opts.bus.emit('com.texther.busy', {
        active: true,
        label: remaining.label,
        cancellable: true,
        owner: 'mcp',
        clientTitle: remaining.clientTitle,
      });
    } else {
      opts.bus.emit('com.texther.busy', {
        active: false,
        label: '',
        cancellable: false,
        owner: 'mcp',
      });
    }
  };

  const cancelCall = (callId: string): boolean => {
    const ac = activeControllers.get(callId);
    if (!ac) return false;
    ac.abort();
    return true;
  };

  const handleResourceRead = async (call: McpIncomingCall): Promise<McpToolResult> => {
    const args = (call.arguments && typeof call.arguments === 'object'
      ? (call.arguments as Record<string, unknown>)
      : {}) as Record<string, unknown>;
    const uri = typeof args['uri'] === 'string' ? args['uri'].trim() : '';
    if (!uri) {
      return mcpToolError('INVALID_OP', 'Missing resource URI.');
    }

    const clientName = call.client?.name?.trim() || 'mcp-client';
    const approved = await approval.ensureApproved(clientName, () =>
      opts.promptApproval({
        clientName,
        ...(call.client?.version ? { clientVersion: call.client.version } : {}),
        toolName: '__resources_read',
        permissionLevel: opts.settings.all().mcp.permission,
      }),
    );
    if (!approved) {
      return mcpToolError('NOT_APPROVED', `Client "${clientName}" was not approved by the user.`);
    }
    if (!opts.settings.all().mcp.enabled) {
      return mcpToolError('NOT_ENABLED', 'MCP access was disabled while awaiting approval.');
    }
    emitGovernanceState();

    try {
      if (uri === 'texther://status') {
        const statusRes = await handleReadTool('texther_status', {}, {
          host: opts.host,
          helper: opts.helper,
          settings: opts.settings,
          captions,
          fs: opts.fs,
          paths: opts.paths,
          hostUiLocale: opts.hostUiLocale ?? 'en_US',
          getJob: (id) => jobs.get(id),
          listCommands: () => MCP_KNOWN_COMMANDS,
        });
        if (!statusRes || statusRes.isError) {
          return statusRes ?? mcpToolError('INTERNAL', 'Failed to resolve texther://status.');
        }
        return makeResourceResult(uri, 'application/json', JSON.stringify(statusRes.structuredContent, null, 2));
      }

      const transcriptMatch = /^texther:\/\/sequence\/([^/]+)\/transcript$/.exec(uri);
      if (transcriptMatch) {
        const seqId = safeDecodeSegment(transcriptMatch[1]!);
        if (!seqId || !isSafeId(seqId)) {
          return mcpToolError('INVALID_OP', `Invalid sequenceId in resource URI "${uri}".`);
        }
        const tr = await captions.getTranscript(seqId);
        if (!tr) {
          return mcpToolError('NO_TRANSCRIPT', `No transcript found for sequence "${seqId}".`);
        }
        const text = tr.segments
          .map((seg) => `[${formatSecondsTag(seg.start)} - ${formatSecondsTag(seg.end)}] ${seg.text}`)
          .join('\n');
        return makeResourceResult(uri, 'text/plain', text);
      }

      const srtMatch = /^texther:\/\/captionset\/([^/]+)\.srt$/.exec(uri);
      if (srtMatch) {
        const captionSetId = safeDecodeSegment(srtMatch[1]!);
        if (!captionSetId || !isSafeId(captionSetId)) {
          return mcpToolError('INVALID_OP', `Invalid captionSetId in resource URI "${uri}".`);
        }
        const set = await captions.getSet(captionSetId);
        if (!set) {
          return mcpToolError('NOT_FOUND', `Caption set "${captionSetId}" not found.`);
        }
        return makeResourceResult(uri, 'text/plain', exportCaptionSet(set, 'srt'));
      }

      const captionSetMatch = /^texther:\/\/captionset\/([^/]+)$/.exec(uri);
      if (captionSetMatch) {
        const captionSetId = safeDecodeSegment(captionSetMatch[1]!);
        if (!captionSetId || !isSafeId(captionSetId)) {
          return mcpToolError('INVALID_OP', `Invalid captionSetId in resource URI "${uri}".`);
        }
        const set = await captions.getSet(captionSetId);
        if (!set) {
          return mcpToolError('NOT_FOUND', `Caption set "${captionSetId}" not found.`);
        }
        return makeResourceResult(uri, 'application/json', JSON.stringify(set, null, 2));
      }

      return mcpToolError('NOT_FOUND', `Unknown MCP resource URI "${uri}".`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return mcpToolError('INTERNAL', `Failed to read MCP resource "${uri}": ${msg}`);
    }
  };

  const handleCall = async (call: McpIncomingCall): Promise<McpToolResult> => {
    await init();

    if (!opts.settings.all().mcp.enabled) {
      return mcpToolError('NOT_ENABLED', 'MCP access is disabled in Texther settings.');
    }

    if (call.tool === '__resources_read') {
      return handleResourceRead(call);
    }

    const toolDef = getMcpTool(call.tool);
    if (!toolDef) {
      return mcpToolError('NOT_FOUND', `Unknown MCP tool "${call.tool}".`);
    }

    const validation = validateToolInput(call.tool, call.arguments ?? {});
    if (!validation.ok) {
      return mcpToolError('INVALID_OP', formatValidationErrors(validation.error));
    }

    const args = (call.arguments ?? {}) as Record<string, unknown>;

    const approved = await approval.ensureApproved(call.client.name, () =>
      opts.promptApproval({
        clientName: call.client.name,
        ...(call.client.version ? { clientVersion: call.client.version } : {}),
        toolName: call.tool,
        permissionLevel: opts.settings.all().mcp.permission,
      }),
    );
    if (!approved) {
      return mcpToolError('NOT_APPROVED', `Client "${call.client.name}" was not approved by the user.`);
    }

    // Minor 1: Re-read settings AFTER approval prompt settles so changes during approval take effect!
    const s = opts.settings.all();
    if (!s.mcp.enabled) {
      return mcpToolError('NOT_ENABLED', 'MCP access was disabled while awaiting approval.');
    }

    const effective = resolveEffectiveToolPermission(toolDef, args);
    if (PERM_RANK[s.mcp.permission] < PERM_RANK[effective.permission]) {
      return mcpToolError(
        'PERMISSION_DENIED',
        `Tool "${call.tool}" requires "${effective.permission}" permission, but Texther is set to "${s.mcp.permission}".`,
      );
    }

    if (toolDef.requiresFrames && !s.mcp.allowFrames) {
      return mcpToolError(
        'PERMISSION_DENIED',
        'Sending video frames is disabled. Enable Settings ▸ AI & MCP ▸ Allow sending video frames.',
      );
    }

    if (effective.destructive && s.mcp.confirmDestructive) {
      let summary = `Execute ${call.tool}`;
      if (call.tool === 'run_command' && typeof args['commandId'] === 'string') {
        summary = `Execute run_command: ${args['commandId']}`;
      } else if (call.tool === 'delete_caption_set' && typeof args['captionSetId'] === 'string') {
        summary = `Delete caption set: ${args['captionSetId']}`;
      } else if (call.tool === 'cut_silence') {
        summary = `Cut silence in place on sequence (${String(args['outputMode'] ?? 'ripple')})`;
      } else if (call.tool === 'censor') {
        summary = `Apply auto-censor (${String(args['method'] ?? 'volume-dip')}/${String(args['sound'] ?? 'beep')})`;
      }
      const confirmed = await opts.promptDestructive({
        clientName: call.client.name,
        toolName: call.tool,
        summary,
      });
      if (!confirmed) {
        return mcpToolError('USER_DECLINED', `User declined destructive action "${call.tool}".`);
      }
    }

    const ac = new AbortController();
    activeControllers.set(call.callId, ac);

    const runTool = async (jobState?: McpJobState): Promise<McpToolResult> => {
      let undoFn: (() => Promise<void>) | undefined;
      let logSummary: string | undefined;

      const onProgress = (p: { progress: number; stage?: string; etaMs?: number }): void => {
        const clamped = Math.max(0, Math.min(1, Number.isFinite(p.progress) ? p.progress : 0));
        if (jobState && jobState.status === 'running') {
          jobState.progress = clamped;
          if (p.stage) jobState.stage = p.stage;
        }
        opts.bus.emit('com.texther.busy', {
          active: true,
          label: call.tool,
          progress: clamped,
          ...(p.stage ? { stage: p.stage } : {}),
          ...(p.etaMs !== undefined ? { etaMs: p.etaMs } : {}),
          cancellable: true,
          owner: 'mcp',
          clientTitle: call.client.name,
        });
        void opts.helper
          .sendMcpProgress?.({
            callId: call.callId,
            progress: clamped,
            total: 1,
            ...(p.stage ? { message: p.stage } : {}),
          })
          .catch(() => {});
      };

      pushBusy(call.callId, call.tool, call.client.name);

      try {
        if (ac.signal.aborted) {
          return mcpToolError('CANCELLED', `Call ${call.callId} was cancelled.`);
        }

        let res = await handleReadTool(call.tool, args, {
          host: opts.host,
          helper: opts.helper,
          settings: opts.settings,
          captions,
          fs: opts.fs,
          paths: opts.paths,
          hostUiLocale: opts.hostUiLocale ?? 'en_US',
          signal: ac.signal,
          getJob: (id) => jobs.get(id),
          listCommands: () => MCP_KNOWN_COMMANDS,
        });

        if (!res) {
          res = await handleCaptionsTool(call.tool, args, {
            host: opts.host,
            helper: opts.helper,
            captions,
            fs: opts.fs,
            paths: opts.paths,
            clientName: call.client.name,
            signal: ac.signal,
            onProgress,
            ...(opts.platform ? { platform: opts.platform } : {}),
            onUndoRegister: (fn) => {
              undoFn = fn;
            },
            onLogSummary: (msg) => {
              logSummary = msg;
            },
          });
        }

        if (!res) {
          res = await handleTimelineTool(call.tool, args, {
            host: opts.host,
            helper: opts.helper,
            bus: opts.bus,
            captions,
            store: opts.store,
            fs: opts.fs,
            paths: opts.paths,
            signal: ac.signal,
            onProgress,
            ...(opts.platform ? { platform: opts.platform } : {}),
            ...(opts.runKnownCommand ? { runKnownCommand: opts.runKnownCommand } : {}),
            onUndoRegister: (fn) => {
              undoFn = fn;
            },
            onLogSummary: (msg) => {
              logSummary = msg;
            },
          });
        }

        if (!res) {
          res = mcpToolError('INTERNAL', `No handler registered for "${call.tool}".`);
        }

        const safeSummary = logSummary ?? (res.isError ? `Error in ${call.tool}` : `${call.tool} OK`);
        activityLog.record({
          clientName: call.client.name,
          tool: call.tool,
          argSummary: Object.keys(args).slice(0, 5).join(', '),
          summary: safeSummary,
          ok: !res.isError,
          ...(undoFn ? { undoFn } : {}),
        });
        emitGovernanceState();

        return res;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        activityLog.record({
          clientName: call.client.name,
          tool: call.tool,
          summary: msg,
          ok: false,
        });
        emitGovernanceState();
        return mcpToolError('INTERNAL', msg);
      } finally {
        activeControllers.delete(call.callId);
        popBusy(call.callId);
      }
    };

    const waitFlag = args['wait'];
    if (waitFlag === false) {
      const jobId = createId('mcpjob');
      const state: McpJobState = {
        jobId,
        tool: call.tool,
        status: 'running',
        progress: 0,
        cancel: async () => {
          ac.abort();
          state.status = 'cancelled';
        },
      };
      jobs.set(jobId, state);
      evictOldJobs();
      void runTool(state).then((res) => {
        if (state.status !== 'cancelled') {
          state.status = res.isError ? 'failed' : 'done';
        }
        if (res.isError) {
          const errObj = res.structuredContent?.['error'] as { message?: string } | undefined;
          if (errObj?.message) state.error = errObj.message;
        }
        state.progress = 1;
        state.result = res;
      });
      const payload = { status: 'running', jobId };
      return {
        content: [{ type: 'text', text: JSON.stringify(payload) }],
        structuredContent: payload,
      };
    }

    return runTool();
  };

  return {
    init,
    handleCall,
    cancelCall,
    approval,
    activityLog,
    captions,
    getJob: (jobId) => jobs.get(jobId),
  };
}
