// spec: MCP_INTEGRATION §4.2, §4.3 (MCP client approval store: persistent timestamps, deduplicated concurrent prompts)
import { type KvFileStore } from '../../bridge/storage/types';

export interface ApprovedClientsDoc {
  version: 1;
  clients: { name: string; approvedAt: string }[];
}

export type ApprovalOutcome = 'deny' | 'allow-session' | 'allow-always';

export interface McpApprovalManager {
  load(): Promise<void>;
  isApproved(clientName: string): boolean;
  listApproved(): string[];
  approve(clientName: string, mode: 'allow-session' | 'allow-always'): Promise<void>;
  revoke(clientName: string): Promise<void>;
  ensureApproved(
    clientName: string,
    promptFn: () => Promise<ApprovalOutcome>,
  ): Promise<boolean>;
}

const DEFAULT_DOC: ApprovedClientsDoc = { version: 1, clients: [] };

export function createMcpApprovalManager(store: KvFileStore): McpApprovalManager {
  const sessionApproved = new Set<string>();
  const alwaysApproved = new Map<string, string>(); // clientName -> original approvedAt ISO
  const pendingPrompts = new Map<string, Promise<boolean>>();
  let loaded = false;

  const persist = async (): Promise<void> => {
    const doc: ApprovedClientsDoc = {
      version: 1,
      clients: [...alwaysApproved.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, approvedAt]) => ({ name, approvedAt })),
    };
    await store.writeJson('mcp-clients.json', doc);
  };

  const load = async (): Promise<void> => {
    const doc = await store.readJson<ApprovedClientsDoc>('mcp-clients.json', () => DEFAULT_DOC);
    alwaysApproved.clear();
    for (const c of doc.clients ?? []) {
      if (c?.name) alwaysApproved.set(c.name, c.approvedAt || new Date().toISOString());
    }
    loaded = true;
  };

  return {
    load,
    isApproved(clientName: string): boolean {
      return alwaysApproved.has(clientName) || sessionApproved.has(clientName);
    },
    listApproved(): string[] {
      return [...new Set([...alwaysApproved.keys(), ...sessionApproved])].sort();
    },
    async approve(clientName: string, mode: 'allow-session' | 'allow-always'): Promise<void> {
      if (mode === 'allow-always') {
        if (!alwaysApproved.has(clientName)) {
          alwaysApproved.set(clientName, new Date().toISOString());
        }
        await persist();
      } else {
        sessionApproved.add(clientName);
      }
    },
    async revoke(clientName: string): Promise<void> {
      sessionApproved.delete(clientName);
      const removed = alwaysApproved.delete(clientName);
      if (removed) await persist();
    },
    async ensureApproved(clientName: string, promptFn: () => Promise<ApprovalOutcome>): Promise<boolean> {
      if (!loaded) await load();
      if (alwaysApproved.has(clientName) || sessionApproved.has(clientName)) return true;

      // Deduplicate concurrent prompts for the same client (Minor 2)
      const existingPrompt = pendingPrompts.get(clientName);
      if (existingPrompt) return existingPrompt;

      const promise = (async (): Promise<boolean> => {
        try {
          const decision = await promptFn();
          if (decision === 'allow-always') {
            if (!alwaysApproved.has(clientName)) {
              alwaysApproved.set(clientName, new Date().toISOString());
            }
            await persist();
            return true;
          }
          if (decision === 'allow-session') {
            sessionApproved.add(clientName);
            return true;
          }
          return false;
        } finally {
          pendingPrompts.delete(clientName);
        }
      })();

      pendingPrompts.set(clientName, promise);
      return promise;
    },
  };
}
