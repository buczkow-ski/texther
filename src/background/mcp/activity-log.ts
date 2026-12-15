// spec: MCP_INTEGRATION §4.3 (Persistent 500-entry MCP Activity Log with sanitized summaries & Undo)
import { type KvFileStore } from '../../bridge/storage/types';
import { type McpActivityEntry } from '../../core/mcp/types';

export interface McpActivityRecord extends McpActivityEntry {
  undoFn?: () => Promise<void>;
}

interface PersistedActivityDoc {
  version: 1;
  entries: McpActivityEntry[];
}

export interface McpActivityLog {
  load(): Promise<void>;
  record(entry: Omit<McpActivityRecord, 'id' | 'timestamp'>): McpActivityEntry;
  list(): McpActivityEntry[];
  undo(id: string): Promise<boolean>;
  clear(): void;
}

const DEFAULT_DOC: PersistedActivityDoc = { version: 1, entries: [] };

function sanitizeSummary(raw: string): string {
  // Never store full transcripts/SRT dumps in the activity log (MCP_INTEGRATION §4 rule 6)
  const oneLine = raw.replace(/\s+/g, ' ').trim();
  return oneLine.length > 140 ? `${oneLine.slice(0, 137)}...` : oneLine;
}

export function createMcpActivityLog(store?: KvFileStore, maxEntries = 500): McpActivityLog {
  const entries: McpActivityRecord[] = [];
  let seq = 1;

  const toPublic = (r: McpActivityRecord): McpActivityEntry => ({
    id: r.id,
    timestamp: r.timestamp,
    clientName: r.clientName,
    tool: r.tool,
    ...(r.argSummary ? { argSummary: r.argSummary } : {}),
    summary: r.summary,
    ok: r.ok,
    ...(r.undoable ? { undoable: true } : {}),
  });

  const persist = (): void => {
    if (!store) return;
    const doc: PersistedActivityDoc = {
      version: 1,
      entries: entries.map(toPublic),
    };
    void store.writeJson('mcp-activity.json', doc);
  };

  return {
    async load(): Promise<void> {
      if (!store) return;
      const doc = await store.readJson<PersistedActivityDoc>('mcp-activity.json', () => DEFAULT_DOC);
      entries.length = 0;
      for (const e of (doc.entries ?? []).slice(-maxEntries)) {
        entries.push({ ...e, undoable: false });
      }
      seq = entries.length + 1;
    },
    record(entry) {
      const rec: McpActivityRecord = {
        ...entry,
        summary: sanitizeSummary(entry.summary),
        ...(entry.argSummary ? { argSummary: sanitizeSummary(entry.argSummary) } : {}),
        id: `mcp-act-${Date.now()}-${seq++}`,
        timestamp: new Date().toISOString(),
        undoable: Boolean(entry.undoFn),
      };
      entries.push(rec);
      while (entries.length > maxEntries) entries.shift();
      persist();
      return toPublic(rec);
    },
    list(): McpActivityEntry[] {
      return entries.map(toPublic);
    },
    async undo(id: string): Promise<boolean> {
      const rec = entries.find((e) => e.id === id);
      if (!rec?.undoFn) return false;
      await rec.undoFn();
      delete rec.undoFn;
      rec.undoable = false;
      persist();
      return true;
    },
    clear() {
      entries.length = 0;
      persist();
    },
  };
}
