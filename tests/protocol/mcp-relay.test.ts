// spec: MCP_INTEGRATION §3, §9 (Spawns scripts/texther-mcp-dev.mjs over stdio against mock-helper-server.mjs)
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import * as crypto from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import * as http from 'node:http';
import * as net from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createMockHelperServer } from '../../scripts/mock-helper-server.mjs';

const RELAY_PATH = resolve(__dirname, '../../scripts/texther-mcp-dev.mjs');

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id?: number | string | null;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

interface JsonRpcNotification {
  jsonrpc: '2.0';
  method: string;
  params?: Record<string, unknown>;
}

function httpPostJson(port: number, token: string, method: 'PUT' | 'POST', pathname: string, body: unknown): Promise<number> {
  return new Promise((resolveStatus, reject) => {
    const payload = Buffer.from(JSON.stringify(body), 'utf8');
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: pathname,
        method,
        headers: {
          Host: `127.0.0.1:${port}`,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': String(payload.length),
        },
      },
      (res) => {
        res.resume();
        res.on('end', () => resolveStatus(res.statusCode ?? 0));
      },
    );
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

/**
 * Minimal RFC 6455 WebSocket subscriber pretending to be the CEP background extension
 * listening to /v1/events for `mcp.request` and `mcp.cancel`.
 */
function connectMockBackgroundWs(
  port: number,
  token: string,
  onEvent: (ev: Record<string, unknown>) => void,
): Promise<{ close(): void }> {
  return new Promise((resolveConn, reject) => {
    const wsKey = crypto.randomBytes(16).toString('base64');
    const sock = net.createConnection({ host: '127.0.0.1', port });
    let buf = Buffer.alloc(0);
    let upgraded = false;

    sock.on('connect', () => {
      sock.write(
        [
          'GET /v1/events HTTP/1.1',
          `Host: 127.0.0.1:${port}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${wsKey}`,
          'Sec-WebSocket-Version: 13',
          `Sec-WebSocket-Protocol: texther.v1, auth.${token}`,
          '',
          '',
        ].join('\r\n'),
      );
    });

    const drainFrames = () => {
      while (buf.length >= 2) {
        const b0 = buf[0]!;
        const b1 = buf[1]!;
        const opcode = b0 & 0x0f;
        let len = b1 & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          offset = 4;
        } else if (len === 127) {
          if (buf.length < 10) return;
          len = Number(buf.readBigUInt64BE(2));
          offset = 10;
        }
        if (buf.length < offset + len) return;
        const payload = buf.subarray(offset, offset + len);
        buf = buf.subarray(offset + len);
        if (opcode === 0x1) {
          try {
            onEvent(JSON.parse(payload.toString('utf8')) as Record<string, unknown>);
          } catch {
            // ignore malformed JSON
          }
        }
      }
    };

    sock.on('data', (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      if (!upgraded) {
        const idx = buf.indexOf('\r\n\r\n');
        if (idx === -1) return;
        const header = buf.subarray(0, idx).toString('utf8');
        buf = buf.subarray(idx + 4);
        if (!header.includes('101')) {
          sock.destroy();
          reject(new Error(`WebSocket upgrade failed: ${header.split('\r\n')[0]}`));
          return;
        }
        upgraded = true;
        resolveConn({ close: () => sock.destroy() });
      }
      drainFrames();
    });

    sock.on('error', (err) => {
      if (!upgraded) reject(err);
    });
  });
}

function createRelayClient(dataDir: string): {
  proc: ChildProcessWithoutNullStreams;
  notifications: JsonRpcNotification[];
  send(msg: Record<string, unknown>): Promise<JsonRpcResponse>;
  notify(msg: Record<string, unknown>): void;
  close(): Promise<void>;
} {
  const proc = spawn(process.execPath, [RELAY_PATH, '--data-dir', dataDir], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buf = '';
  const waiters = new Map<string, (resp: JsonRpcResponse) => void>();
  const notifications: JsonRpcNotification[] = [];

  proc.stdout.on('data', (chunk: Buffer) => {
    buf += chunk.toString('utf8');
    let nl = buf.indexOf('\n');
    while (nl !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) {
        const parsed = JSON.parse(line) as JsonRpcResponse & { method?: string; params?: Record<string, unknown> };
        if (parsed.id !== undefined && parsed.id !== null) {
          const key = String(parsed.id);
          const fn = waiters.get(key);
          if (fn) {
            waiters.delete(key);
            fn(parsed);
          }
        } else if (typeof parsed.method === 'string') {
          notifications.push({
            jsonrpc: '2.0',
            method: parsed.method,
            ...(parsed.params !== undefined ? { params: parsed.params } : {}),
          });
        }
      }
      nl = buf.indexOf('\n');
    }
  });

  return {
    proc,
    notifications,
    send(msg) {
      return new Promise((resolveResp, reject) => {
        const id = String(msg['id']);
        const timer = setTimeout(() => {
          waiters.delete(id);
          reject(new Error(`Timeout waiting for JSON-RPC response id=${id}`));
        }, 5000);
        waiters.set(id, (resp) => {
          clearTimeout(timer);
          resolveResp(resp);
        });
        proc.stdin.write(JSON.stringify(msg) + '\n');
      });
    },
    notify(msg) {
      proc.stdin.write(JSON.stringify(msg) + '\n');
    },
    async close() {
      proc.stdin.end();
      await new Promise<void>((res) => {
        if (proc.exitCode !== null) return res();
        proc.once('exit', () => res());
        setTimeout(() => {
          proc.kill();
          res();
        }, 2000);
      });
    },
  };
}

describe('MCP stdio dev relay protocol integration', () => {
  const tempDirs: string[] = [];
  const servers: { close(): Promise<void> }[] = [];
  const sockets: { close(): void }[] = [];

  afterEach(async () => {
    while (sockets.length > 0) {
      sockets.pop()!.close();
    }
    while (servers.length > 0) {
      await servers.pop()!.close();
    }
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('handles initialize, ping, static tools/list (24 tools), prompts/list, and TEXTHER_NOT_RUNNING when daemon is down', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tx-mcp-down-'));
    tempDirs.push(dir);
    const client = createRelayClient(dir);
    try {
      const init = await client.send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', clientInfo: { name: 'test-client', version: '1.0' } },
      });
      expect(init.error).toBeUndefined();
      expect(init.result?.['protocolVersion']).toBe('2025-06-18');

      client.notify({ jsonrpc: '2.0', method: 'notifications/initialized' });

      const ping = await client.send({ jsonrpc: '2.0', id: 2, method: 'ping' });
      expect(ping.error).toBeUndefined();

      const tools = await client.send({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
      const list = tools.result?.['tools'] as { name: string }[];
      expect(list.length).toBe(24);

      const prompts = await client.send({ jsonrpc: '2.0', id: 4, method: 'prompts/list' });
      expect((prompts.result?.['prompts'] as unknown[]).length).toBe(4);

      const callDown = await client.send({
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'texther_status', arguments: {} },
      });
      expect(callDown.result?.['isError']).toBe(true);
      const errPayload = callDown.result?.['structuredContent'] as { error?: { code?: string } };
      expect(errPayload?.error?.code).toBe('TEXTHER_NOT_RUNNING');
    } finally {
      await client.close();
    }
  });

  it('connects to live mock-helper-server and completes tools/call round-trip with progress', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tx-mcp-live-'));
    tempDirs.push(dir);
    const srv = createMockHelperServer();
    const { port, token } = await srv.listen(0);
    servers.push(srv);
    mkdirSync(join(dir, 'run'), { recursive: true });
    writeFileSync(
      join(dir, 'run', 'session.json'),
      JSON.stringify({ port, token, pid: process.pid, protocol: 1, startedAt: new Date().toISOString() }),
    );

    // Register a live MCP registry just like the CEP background extension does
    const regStatus = await httpPostJson(port, token, 'PUT', '/v1/mcp/registry', {
      registryVersion: 1,
      tools: [
        {
          name: 'texther_status',
          title: 'Texther Status',
          description: 'Returns active sequence & language status',
          annotations: { readOnlyHint: true },
          inputSchema: { type: 'object', properties: { verbose: { type: 'boolean' } } },
        },
      ],
      resources: [],
      resourceTemplates: [],
      prompts: [],
    });
    expect(regStatus).toBe(200);

    const observedRequests: Record<string, unknown>[] = [];
    const bgWs = await connectMockBackgroundWs(port, token, (ev) => {
      if (ev['type'] === 'mcp.request') {
        observedRequests.push(ev);
        const callId = String(ev['callId']);
        void (async () => {
          await httpPostJson(port, token, 'POST', '/v1/mcp/progress', {
            callId,
            progress: 1,
            total: 2,
            message: 'Collecting Premiere status',
          });
          await httpPostJson(port, token, 'POST', '/v1/mcp/response', {
            callId,
            result: {
              ok: true,
              uiLanguage: 'pl',
              activeSequence: { id: 'seq-1', name: 'Main Edit' },
            },
          });
        })();
      }
    });
    sockets.push(bgWs);

    const client = createRelayClient(dir);
    try {
      const init = await client.send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-03-26', clientInfo: { name: 'claude-code', version: '1.0' } },
      });
      expect(init.result?.['protocolVersion']).toBe('2025-03-26');
      client.notify({ jsonrpc: '2.0', method: 'notifications/initialized' });

      const tools = await client.send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
      expect((tools.result?.['tools'] as { name: string }[]).map((t) => t.name)).toEqual(['texther_status']);

      const callResp = await client.send({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'texther_status',
          arguments: { verbose: true },
          _meta: { progressToken: 'prog-42' },
        },
      });

      expect(callResp.error).toBeUndefined();
      expect(callResp.result?.['isError']).toBeUndefined();
      const structured = callResp.result?.['structuredContent'] as {
        ok?: boolean;
        uiLanguage?: string;
        activeSequence?: { id: string; name: string };
      };
      expect(structured?.ok).toBe(true);
      expect(structured?.uiLanguage).toBe('pl');
      expect(structured?.activeSequence?.name).toBe('Main Edit');

      expect(observedRequests.length).toBe(1);
      expect(observedRequests[0]?.['tool']).toBe('texther_status');
      expect((observedRequests[0]?.['arguments'] as { verbose?: boolean })?.verbose).toBe(true);

      const prog = client.notifications.find((n) => n.method === 'notifications/progress');
      expect(prog).toBeDefined();
      expect(prog?.params?.['progressToken']).toBe('prog-42');
      expect(prog?.params?.['progress']).toBe(1);
      expect(prog?.params?.['total']).toBe(2);
    } finally {
      await client.close();
    }
  });

  it('forwards notifications/cancelled to /v1/mcp/cancel for an in-flight tools/call', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tx-mcp-cancel-'));
    tempDirs.push(dir);
    const srv = createMockHelperServer();
    const { port, token } = await srv.listen(0);
    servers.push(srv);
    mkdirSync(join(dir, 'run'), { recursive: true });
    writeFileSync(
      join(dir, 'run', 'session.json'),
      JSON.stringify({ port, token, pid: process.pid, protocol: 1, startedAt: new Date().toISOString() }),
    );

    await httpPostJson(port, token, 'PUT', '/v1/mcp/registry', {
      registryVersion: 1,
      tools: [
        {
          name: 'create_captions',
          title: 'Create Captions',
          description: 'Long-running transcription',
          annotations: {},
          inputSchema: { type: 'object', properties: {} },
        },
      ],
      resources: [],
      resourceTemplates: [],
      prompts: [],
    });

    let resolveRequestArrived!: (callId: string) => void;
    const requestArrived = new Promise<string>((res) => {
      resolveRequestArrived = res;
    });
    const cancelledCallIds: string[] = [];

    const bgWs = await connectMockBackgroundWs(port, token, (ev) => {
      if (ev['type'] === 'mcp.request') {
        resolveRequestArrived(String(ev['callId']));
      } else if (ev['type'] === 'mcp.cancel') {
        const callId = String(ev['callId']);
        cancelledCallIds.push(callId);
        void httpPostJson(port, token, 'POST', '/v1/mcp/response', {
          callId,
          error: { code: 'CANCELLED', message: 'Cancelled by MCP client' },
        });
      }
    });
    sockets.push(bgWs);

    const client = createRelayClient(dir);
    try {
      await client.send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', clientInfo: { name: 'cancel-tester', version: '1.0' } },
      });
      client.notify({ jsonrpc: '2.0', method: 'notifications/initialized' });

      // Start an in-flight tools/call
      const pendingCall = client.send({
        jsonrpc: '2.0',
        id: 99,
        method: 'tools/call',
        params: { name: 'create_captions', arguments: {} },
      });

      // Wait until the helper broker dispatches mcp.request to the background extension
      const inFlightCallId = await requestArrived;

      // Send MCP cancellation notification referencing requestId 99
      client.notify({
        jsonrpc: '2.0',
        method: 'notifications/cancelled',
        params: { requestId: 99, reason: 'User pressed Esc' },
      });

      const resp = await pendingCall;
      expect(cancelledCallIds).toEqual([inFlightCallId]);
      expect(resp.result?.['isError']).toBe(true);
      const err = (resp.result?.['structuredContent'] as { error?: { code?: string } })?.error;
      expect(err?.code).toBe('CANCELLED');
    } finally {
      await client.close();
    }
  });
});
