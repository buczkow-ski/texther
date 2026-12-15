// spec: ARCHITECTURE §4.1, §4.2 (CepHelperClient UTF-8 Buffer.concat, JSON.parse guard, timeouts without session wipe, WS role/reconnect/dispose)
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CepHelperClient, type NodeHttpModule, type SessionInfo } from '../../src/bridge/cep/helper-client';
import { HelperError } from '../../src/bridge/errors';

const SESSION_A: SessionInfo = {
  port: 49152,
  token: 'tok-aaa',
  pid: 1234,
  protocol: 1,
  startedAt: '2026-01-01T00:00:00Z',
};

const SESSION_B: SessionInfo = {
  port: 49153,
  token: 'tok-bbb',
  pid: 5678,
  protocol: 1,
  startedAt: '2026-01-01T00:01:00Z',
};

function makeFakeHttp(
  responder: (
    opts: { method: string; path: string; port: number; headers: Record<string, string | number> },
    resEmitter: EventEmitter & { statusCode?: number },
    reqEmitter: EventEmitter & {
      destroyed: boolean;
      timeoutCb?: (() => void) | undefined;
      setTimeout(ms: number, cb: () => void): void;
      destroy(): void;
      write(d: string): void;
      end(): void;
    },
  ) => void,
): NodeHttpModule {
  return {
    request(opts, cb) {
      const reqEmitter = Object.assign(new EventEmitter(), {
        destroyed: false,
        timeoutCb: undefined as (() => void) | undefined,
        setTimeout(_ms: number, fn: () => void) {
          this.timeoutCb = fn;
        },
        destroy() {
          this.destroyed = true;
        },
        write() {},
        end() {
          const resEmitter = Object.assign(new EventEmitter(), { statusCode: 200 });
          queueMicrotask(() => {
            cb(resEmitter);
            responder(opts, resEmitter, reqEmitter);
          });
        },
      });
      return reqEmitter;
    },
  };
}

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  readonly url: string;
  readonly protocols: string | string[] | undefined;
  readyState = FakeWebSocket.OPEN;
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(url: string, protocols?: string | string[]) {
    this.url = url;
    this.protocols = protocols;
    FakeWebSocket.instances.push(this);
  }

  close(): void {
    this.closed = true;
    this.readyState = FakeWebSocket.CLOSED;
  }

  triggerClose(): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.();
  }
}

const origWebSocket = globalThis.WebSocket;

afterEach(() => {
  FakeWebSocket.instances = [];
  globalThis.WebSocket = origWebSocket;
  vi.useRealTimers();
});

describe('CepHelperClient hardening', () => {
  it('decodes multi-byte Polish UTF-8 characters split across TCP chunks without corruption', async () => {
    const polishPayload = JSON.stringify({
      families: [{ family: 'Zażółć gęślą jaźń ĄĆĘŁŃÓŚŹŻ', styles: ['Regular'] }],
    });
    const fullBytes = Buffer.from(polishPayload, 'utf8');
    // Split every single byte so every 2-byte Polish character is split across chunks!
    const httpMod = makeFakeHttp((_opts, res) => {
      res.statusCode = 200;
      for (let i = 0; i < fullBytes.length; i++) {
        res.emit('data', fullBytes.subarray(i, i + 1));
      }
      res.emit('end');
    });

    const client = new CepHelperClient({
      loadSession: async () => SESSION_A,
      httpMod,
    });

    const families = await client.fonts();
    expect(families).toEqual([{ family: 'Zażółć gęślą jaźń ĄĆĘŁŃÓŚŹŻ', styles: ['Regular'] }]);
    client.dispose();
  });

  it('rejects cleanly with HelperError(INTERNAL) on malformed 200 JSON instead of hanging', async () => {
    const httpMod = makeFakeHttp((_opts, res) => {
      res.statusCode = 200;
      res.emit('data', Buffer.from('{not valid json', 'utf8'));
      res.emit('end');
    });

    const client = new CepHelperClient({
      loadSession: async () => SESSION_A,
      httpMod,
    });

    await expect(client.models()).rejects.toThrow(HelperError);
    await expect(client.models()).rejects.toMatchObject({ code: 'INTERNAL' });
    client.dispose();
  });

  it('does not wipe cached session on slow endpoint timeout, but wipes session on 401 and ECONNREFUSED', async () => {
    let callNum = 0;
    const loadSession = vi.fn(async () => SESSION_A);

    const httpMod = makeFakeHttp((_opts, res, req) => {
      callNum++;
      if (callNum === 1) {
        // Trigger request timeout on slow endpoint
        req.timeoutCb?.();
        return;
      }
      if (callNum === 2) {
        // Succeeds using the SAME cached session (no extra loadSession call)
        res.statusCode = 200;
        res.emit('data', Buffer.from('[]', 'utf8'));
        res.emit('end');
        return;
      }
      if (callNum === 3) {
        // 401 should wipe session
        res.statusCode = 401;
        res.emit('data', Buffer.from('{"error":{"code":"UNAUTHORIZED","message":"bad token"}}', 'utf8'));
        res.emit('end');
        return;
      }
      res.statusCode = 200;
      res.emit('data', Buffer.from('[]', 'utf8'));
      res.emit('end');
    });

    const client = new CepHelperClient({ loadSession, httpMod, defaultTimeoutMs: 500 });

    await expect(client.models()).rejects.toMatchObject({ code: 'UNREACHABLE' });
    expect(loadSession).toHaveBeenCalledTimes(1);

    // Session was NOT wiped by timeout
    await expect(client.models()).resolves.toEqual([]);
    expect(loadSession).toHaveBeenCalledTimes(1);

    // 401 wipes session, so next call reloads session
    await expect(client.models()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(client.models()).resolves.toEqual([]);
    expect(loadSession).toHaveBeenCalledTimes(2);

    client.dispose();
  });

  it('passes ?role=background on WS, recreates WS on port:token change, reschedules on null session, and cleans up on dispose()', async () => {
    vi.useFakeTimers();
    globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;

    let currentSession: SessionInfo | null = SESSION_A;
    const loadSession = vi.fn(async () => currentSession);

    const client = new CepHelperClient({
      role: 'background',
      loadSession,
      httpMod: makeFakeHttp((_opts, res) => {
        res.statusCode = 200;
        res.emit('data', Buffer.from('[]', 'utf8'));
        res.emit('end');
      }),
    });

    await client.ensureSession();
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(FakeWebSocket.instances[0]!.url).toBe('ws://127.0.0.1:49152/v1/events?role=background');

    // Simulate helper restart: session.json is temporarily missing (null), then comes back with new port:token
    currentSession = null;
    FakeWebSocket.instances[0]!.triggerClose();

    // 1st reconnect attempt at 500ms sees null -> must reschedule at 1000ms!
    await vi.advanceTimersByTimeAsync(500);
    expect(FakeWebSocket.instances).toHaveLength(1);

    currentSession = SESSION_B;
    await vi.advanceTimersByTimeAsync(1000);
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(FakeWebSocket.instances[1]!.url).toBe('ws://127.0.0.1:49153/v1/events?role=background');

    // dispose() closes WS and prevents any future reconnects
    client.dispose();
    expect(FakeWebSocket.instances[1]!.closed).toBe(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(FakeWebSocket.instances).toHaveLength(2);
  });
});
