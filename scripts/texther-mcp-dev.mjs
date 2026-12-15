#!/usr/bin/env node
// spec: MCP_INTEGRATION §2, §3, §7.2, §8, PLAN Phase 19
// Local stdio JSON-RPC 2.0 MCP dev relay talking strictly to 127.0.0.1:<port> from session.json.
import * as crypto from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import * as http from 'node:http';
import * as net from 'node:net';
import * as os from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_MANIFEST_PATH = resolve(ROOT, 'dist/cep/mcp/tools.json');
const MAX_LINE_BYTES = 8 * 1024 * 1024;
const SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26'];
const LATEST_VERSION = SUPPORTED_VERSIONS[0];

const LOG_LEVELS = {
  debug: 0,
  info: 1,
  notice: 1,
  warning: 2,
  warn: 2,
  error: 3,
  critical: 4,
  alert: 4,
  emergency: 4,
};

function parseCliArgs(argv) {
  let dataDir = null;
  let logLevel = 'warn';
  let clientNameOverride = null;
  let manifestPath = DEFAULT_MANIFEST_PATH;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--data-dir' && argv[i + 1]) {
      dataDir = resolve(argv[++i]);
    } else if (a === '--log-level' && argv[i + 1]) {
      logLevel = String(argv[++i]).toLowerCase();
    } else if (a === '--client-name-override' && argv[i + 1]) {
      clientNameOverride = String(argv[++i]);
    } else if (a === '--manifest' && argv[i + 1]) {
      manifestPath = resolve(argv[++i]);
    }
  }

  return {
    dataDir: dataDir ?? defaultDataDir(),
    logLevel,
    clientNameOverride,
    manifestPath,
  };
}

function defaultDataDir() {
  const home = os.homedir();
  if (process.platform === 'win32') {
    const appData = process.env['APPDATA'] ?? join(home, 'AppData', 'Roaming');
    return join(appData, 'Texther');
  }
  if (process.platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'Texther');
  }
  const xdg = process.env['XDG_CONFIG_HOME'] ?? join(home, '.config');
  return join(xdg, 'Texther');
}

function negotiateVersion(clientVersion) {
  if (typeof clientVersion === 'string' && SUPPORTED_VERSIONS.includes(clientVersion)) {
    return clientVersion;
  }
  return LATEST_VERSION;
}

function toWireTool(t) {
  return {
    name: t.name,
    title: t.title,
    description: t.description,
    annotations: t.annotations,
    inputSchema: t.inputSchema,
    ...(t.outputSchema ? { outputSchema: t.outputSchema } : {}),
  };
}

function loadStaticManifest(manifestPath) {
  if (existsSync(manifestPath)) {
    try {
      return JSON.parse(readFileSync(manifestPath, 'utf8'));
    } catch {
      // fall through to minimal built-in fallback
    }
  }
  return {
    schemaVersion: 1,
    registryVersion: 0,
    protocolVersions: SUPPORTED_VERSIONS,
    serverInfo: { name: 'texther', title: 'Texther for Premiere Pro', version: '0.1.0' },
    instructions:
      'Call texther_status first and reply in uiLanguage. All times are seconds on the sequence timeline.',
    tools: [],
    resources: [
      {
        uri: 'texther://status',
        name: 'texther_status',
        title: 'Texther Status',
        description: 'Current Texther, Premiere Pro, active sequence, and MCP status JSON.',
        mimeType: 'application/json',
      },
    ],
    resourceTemplates: [
      {
        uriTemplate: 'texther://sequence/{sequenceId}/transcript',
        name: 'sequence_transcript',
        title: 'Sequence Transcript',
        description: 'Plain-text transcript paragraphs with timeline timestamps for a sequence.',
        mimeType: 'text/plain',
      },
      {
        uriTemplate: 'texther://captionset/{captionSetId}',
        name: 'captionset_json',
        title: 'Caption Set JSON',
        description: 'Full Caption Set JSON document.',
        mimeType: 'application/json',
      },
      {
        uriTemplate: 'texther://captionset/{captionSetId}.srt',
        name: 'captionset_srt',
        title: 'Caption Set SRT',
        description: 'SubRip (.srt) export of a Caption Set.',
        mimeType: 'text/plain',
      },
    ],
    prompts: [],
  };
}

function readSession(dataDir) {
  const sessionPath = join(dataDir, 'run', 'session.json');
  if (!existsSync(sessionPath)) return null;
  try {
    // M7: Verify owner-only permissions on POSIX (mode 0600 & current UID) before reading token
    if (process.platform !== 'win32' && typeof process.getuid === 'function') {
      const st = statSync(sessionPath);
      if (st.uid !== process.getuid() || (st.mode & 0o077) !== 0) {
        process.stderr.write('[texther-mcp-dev] Refusing session.json with insecure permissions\n');
        return null;
      }
    }
    const raw = JSON.parse(readFileSync(sessionPath, 'utf8'));
    const port = Number(raw.port);
    const token = typeof raw.token === 'string' ? raw.token : '';
    if (!Number.isInteger(port) || port < 1 || port > 65535 || token.length === 0) {
      return null;
    }
    return { port, token, pid: raw.pid };
  } catch {
    return null;
  }
}

function httpRequestLocal(session, method, pathname, bodyObj, timeoutMs = 15000) {
  return new Promise((resolveReq, rejectReq) => {
    const payload = bodyObj !== undefined ? Buffer.from(JSON.stringify(bodyObj), 'utf8') : null;
    const headers = {
      Host: `127.0.0.1:${session.port}`,
      Authorization: `Bearer ${session.token}`,
    };
    if (payload) {
      headers['Content-Type'] = 'application/json; charset=utf-8';
      headers['Content-Length'] = String(payload.length);
    }

    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: session.port,
        path: pathname,
        method,
        headers,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          if (text.trim().length > 0) {
            try {
              json = JSON.parse(text);
            } catch {
              json = null;
            }
          }
          resolveReq({ status: res.statusCode ?? 0, text, json });
        });
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error('HTTP_TIMEOUT'));
    });
    req.on('error', rejectReq);
    if (payload) req.write(payload);
    req.end();
  });
}

function renderLocalPrompt(name, args = {}) {
  const replyLangRule =
    'Call texther_status first and reply to the user in uiLanguage (unless the user asked in another language).';
  if (name === 'caption_sequence') {
    const lang = (args.language || 'auto').trim() || 'auto';
    const style = (args.style || '').trim();
    const styleClause = style ? ` using style "${style}"` : '';
    return {
      ok: true,
      result: {
        description: 'Create captions for the active sequence, verify them, and fix obvious recognition errors.',
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text:
                `${replyLangRule} Create captions for the active sequence in language "${lang}"${styleClause} ` +
                'using create_captions; inspect the result with get_caption_set; and fix any obvious speech-recognition errors with edit_captions using expectedRevision.',
            },
          },
        ],
      },
    };
  }
  if (name === 'proofread_captions') {
    const id = String(args.captionSetId || '').trim();
    if (!id) return { ok: false, message: 'Missing required argument "captionSetId"' };
    return {
      ok: true,
      result: {
        description: 'Fix spelling, punctuation, and casing in a Caption Set without altering timing.',
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text:
                `${replyLangRule} Read Caption Set "${id}" with get_caption_set. ` +
                'Fix spelling, punctuation, capitalization, and terminology without changing segment timings. ' +
                'Apply all corrections in a single edit_captions batch with expectedRevision set to the revision you read.',
            },
          },
        ],
      },
    };
  }
  if (name === 'translate_captions') {
    const id = String(args.captionSetId || '').trim();
    const targetLang = String(args.targetLanguage || '').trim();
    if (!id) return { ok: false, message: 'Missing required argument "captionSetId"' };
    if (!targetLang) return { ok: false, message: 'Missing required argument "targetLanguage"' };
    return {
      ok: true,
      result: {
        description:
          'Duplicate a Caption Set, translate every segment keeping timing, and render on a separate track.',
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text:
                `${replyLangRule} Read Caption Set "${id}" with get_caption_set. ` +
                `Duplicate it with create_captions using source { kind: "captionSet", captionSetId: "${id}", keepTiming: true } and language "${targetLang}" (render: false). ` +
                'Translate each segment keeping its exact timing and respecting maxCharsPerLine, apply the translated text via edit_captions with expectedRevision, and render the translated set onto a separate track.',
            },
          },
        ],
      },
    };
  }
  if (name === 'shorten_captions') {
    const id = String(args.captionSetId || '').trim();
    if (!id) return { ok: false, message: 'Missing required argument "captionSetId"' };
    const maxChars = String(args.maxChars || '20').trim() || '20';
    return {
      ok: true,
      result: {
        description: 'Condense long caption segments for vertical video within a character limit.',
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text:
                `${replyLangRule} Read Caption Set "${id}" with get_caption_set. ` +
                `Condense long captions for vertical video so lines stay within ${maxChars} characters per line while preserving meaning and timing. ` +
                'Apply edits via edit_captions using expectedRevision.',
            },
          },
        ],
      },
    };
  }
  return { ok: false, message: `Unknown prompt "${name}"` };
}

function makeToolError(code, message, hint) {
  const error = {
    code,
    message,
    ...(hint ? { hint } : {}),
  };
  const structuredContent = { error };
  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
    structuredContent,
  };
}

/**
 * Minimal zero-dependency RFC 6455 WebSocket client for localhost /v1/events.
 */
class LocalWsClient {
  constructor(onEvent, logFn) {
    this.onEvent = onEvent;
    this.log = logFn;
    this.socket = null;
    this.buffer = Buffer.alloc(0);
    this.upgraded = false;
    this.connectedKey = null;
    this.connectingPromise = null;
  }

  ensureConnected(session) {
    const key = `${session.port}:${session.token}`;
    if (this.socket && !this.socket.destroyed && this.upgraded && this.connectedKey === key) {
      return Promise.resolve(true);
    }
    if (this.connectingPromise && this.connectedKey === key) {
      return this.connectingPromise;
    }
    this.close();
    this.connectedKey = key;

    this.connectingPromise = new Promise((resolveConn) => {
      const wsKey = crypto.randomBytes(16).toString('base64');
      const expectedAccept = crypto
        .createHash('sha1')
        .update(`${wsKey}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
        .digest('base64');

      const sock = net.createConnection({ host: '127.0.0.1', port: session.port });
      this.socket = sock;
      this.buffer = Buffer.alloc(0);
      this.upgraded = false;
      let settled = false;

      const finish = (okVal) => {
        if (!settled) {
          settled = true;
          this.connectingPromise = null;
          resolveConn(okVal);
        }
      };

      const timer = setTimeout(() => {
        if (!this.upgraded) {
          sock.destroy();
          finish(false);
        }
      }, 2000);

      sock.on('connect', () => {
        const req = [
          'GET /v1/events HTTP/1.1',
          `Host: 127.0.0.1:${session.port}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${wsKey}`,
          'Sec-WebSocket-Version: 13',
          `Sec-WebSocket-Protocol: texther.v1, auth.${session.token}`,
          '',
          '',
        ].join('\r\n');
        sock.write(req);
      });

      sock.on('data', (chunk) => {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        if (!this.upgraded) {
          const idx = this.buffer.indexOf('\r\n\r\n');
          if (idx === -1) return;
          const headerText = this.buffer.subarray(0, idx).toString('utf8');
          this.buffer = this.buffer.subarray(idx + 4);
          const [statusLine, ...rest] = headerText.split('\r\n');
          clearTimeout(timer);
          if (!statusLine || !statusLine.includes('101')) {
            sock.destroy();
            finish(false);
            return;
          }
          let acceptOk = false;
          for (const h of rest) {
            const sep = h.indexOf(':');
            if (sep > 0 && h.slice(0, sep).trim().toLowerCase() === 'sec-websocket-accept') {
              acceptOk = h.slice(sep + 1).trim() === expectedAccept;
            }
          }
          if (!acceptOk) {
            sock.destroy();
            finish(false);
            return;
          }
          this.upgraded = true;
          finish(true);
        }
        this.drainFrames();
      });

      sock.on('error', (err) => {
        clearTimeout(timer);
        this.log('debug', `WS error: ${err.message}`);
        finish(false);
      });

      sock.on('close', () => {
        clearTimeout(timer);
        this.upgraded = false;
        if (this.socket === sock) {
          this.socket = null;
        }
        finish(false);
      });
    });

    return this.connectingPromise;
  }

  drainFrames() {
    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let offset = 2;

      if (len === 126) {
        if (this.buffer.length < 4) return;
        len = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (this.buffer.length < 10) return;
        len = Number(this.buffer.readBigUInt64BE(2));
        offset = 10;
      }

      const maskBytes = masked ? 4 : 0;
      if (this.buffer.length < offset + maskBytes + len) return;

      const mask = masked ? this.buffer.subarray(offset, offset + 4) : null;
      offset += maskBytes;
      const payload = Buffer.from(this.buffer.subarray(offset, offset + len));
      this.buffer = this.buffer.subarray(offset + len);

      if (mask) {
        for (let i = 0; i < payload.length; i++) {
          payload[i] ^= mask[i % 4];
        }
      }

      if (opcode === 0x1) {
        try {
          const ev = JSON.parse(payload.toString('utf8'));
          this.onEvent(ev);
        } catch {
          // ignore malformed WS frame
        }
      } else if (opcode === 0x8) {
        this.close();
        return;
      }
    }
  }

  close() {
    if (this.socket && !this.socket.destroyed) {
      try {
        this.socket.destroy();
      } catch {
        // ignore
      }
    }
    this.socket = null;
    this.upgraded = false;
    this.connectedKey = null;
    this.connectingPromise = null;
  }
}

export function startDevRelay(opts = {}) {
  const dataDir = opts.dataDir ?? defaultDataDir();
  const manifestPath = opts.manifestPath ?? DEFAULT_MANIFEST_PATH;
  const clientNameOverride = opts.clientNameOverride ?? null;
  const stdin = opts.stdin ?? process.stdin;
  const stdout = opts.stdout ?? process.stdout;
  const stderr = opts.stderr ?? process.stderr;

  let currentLogLevel = LOG_LEVELS[opts.logLevel ?? 'warn'] ?? LOG_LEVELS.warn;
  const staticManifest = loadStaticManifest(manifestPath);

  let clientInfo = { name: clientNameOverride ?? 'mcp-client', version: '0.0.0' };
  const activeCallsByRequestId = new Map(); // String(reqId) -> callId
  const progressTokensByCallId = new Map(); // callId -> progressToken
  let callCounter = 0;
  let closed = false;

  function log(level, message) {
    const lvl = LOG_LEVELS[level] ?? LOG_LEVELS.info;
    if (lvl >= currentLogLevel) {
      stderr.write(`[texther-mcp] [${level}] ${message}\n`);
    }
  }

  function writeJsonRpc(msg) {
    if (closed) return;
    stdout.write(`${JSON.stringify(msg)}\n`);
  }

  function sendResult(id, result) {
    writeJsonRpc({ jsonrpc: '2.0', id, result });
  }

  function sendError(id, code, message, data) {
    writeJsonRpc({
      jsonrpc: '2.0',
      id,
      error: {
        code,
        message,
        ...(data !== undefined ? { data } : {}),
      },
    });
  }

  function sendNotification(method, params) {
    writeJsonRpc({ jsonrpc: '2.0', method, ...(params !== undefined ? { params } : {}) });
  }

  const wsClient = new LocalWsClient((ev) => {
    if (!ev || typeof ev !== 'object') return;
    if (ev.type === 'mcp.progress' && typeof ev.callId === 'string') {
      const progressToken = progressTokensByCallId.get(ev.callId);
      if (progressToken !== undefined) {
        sendNotification('notifications/progress', {
          progressToken,
          progress: Number(ev.progress ?? 0),
          ...(ev.total !== undefined ? { total: Number(ev.total) } : {}),
          ...(ev.message !== undefined ? { message: String(ev.message) } : {}),
        });
      }
    } else if (ev.type === 'mcp.registryChanged') {
      sendNotification('notifications/tools/list_changed', {});
      sendNotification('notifications/resources/list_changed', {});
    }
  }, log);

  async function fetchLiveRegistry() {
    const session = readSession(dataDir);
    if (!session) return null;
    try {
      const resp = await httpRequestLocal(session, 'GET', '/v1/mcp/registry', undefined, 3000);
      if (resp.status === 200 && resp.json && typeof resp.json === 'object') {
        void wsClient.ensureConnected(session);
        return resp.json;
      }
    } catch (err) {
      log('debug', `Live registry unavailable: ${err instanceof Error ? err.message : String(err)}`);
    }
    return null;
  }

  async function handleRequest(msg) {
    const hasId = Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== undefined;
    const id = hasId ? msg.id : null;
    const method = msg.method;
    const params = msg.params && typeof msg.params === 'object' ? msg.params : {};

    if (typeof method !== 'string') {
      if (hasId) sendError(id, -32600, 'Invalid Request: method must be a string');
      return;
    }

    // Notifications (no id)
    if (method === 'notifications/initialized') {
      log('info', 'MCP client initialized');
      return;
    }

    if (method === 'notifications/cancelled') {
      const reqId = params.requestId;
      if (reqId !== undefined) {
        const callId = activeCallsByRequestId.get(String(reqId));
        if (callId) {
          const session = readSession(dataDir);
          if (session) {
            try {
              await httpRequestLocal(session, 'POST', '/v1/mcp/cancel', { callId }, 3000);
              log('info', `Forwarded cancel for request ${String(reqId)} (callId=${callId})`);
            } catch (err) {
              log('warn', `Failed to forward cancel: ${err instanceof Error ? err.message : String(err)}`);
            }
          }
        }
      }
      return;
    }

    if (method === 'initialize') {
      if (params.clientInfo && typeof params.clientInfo === 'object') {
        const rawName = typeof params.clientInfo.name === 'string' ? params.clientInfo.name : 'mcp-client';
        const rawVersion = typeof params.clientInfo.version === 'string' ? params.clientInfo.version : '0.0.0';
        clientInfo = {
          name: clientNameOverride ?? rawName,
          version: rawVersion,
        };
      }
      const negotiated = negotiateVersion(params.protocolVersion);
      // Opportunistically attach WS if daemon is already up
      const session = readSession(dataDir);
      if (session) {
        void wsClient.ensureConnected(session);
      }

      sendResult(id, {
        protocolVersion: negotiated,
        capabilities: {
          tools: { listChanged: true },
          resources: { listChanged: true },
          prompts: { listChanged: false },
          logging: {},
        },
        serverInfo: staticManifest.serverInfo ?? {
          name: 'texther',
          title: 'Texther for Premiere Pro',
          version: '0.1.0',
        },
        instructions: staticManifest.instructions ?? '',
      });
      return;
    }

    if (method === 'ping') {
      sendResult(id, {});
      return;
    }

    if (method === 'logging/setLevel') {
      const level = typeof params.level === 'string' ? params.level.toLowerCase() : '';
      if (!(level in LOG_LEVELS)) {
        sendError(id, -32602, `Invalid log level: "${String(params.level)}"`);
        return;
      }
      currentLogLevel = LOG_LEVELS[level];
      sendResult(id, {});
      return;
    }

    if (method === 'tools/list') {
      const live = await fetchLiveRegistry();
      const rawTools = live && Array.isArray(live.tools) ? live.tools : staticManifest.tools ?? [];
      sendResult(id, { tools: rawTools.map(toWireTool) });
      return;
    }

    if (method === 'resources/list') {
      const live = await fetchLiveRegistry();
      const resources = live && Array.isArray(live.resources) ? live.resources : staticManifest.resources ?? [];
      sendResult(id, { resources });
      return;
    }

    if (method === 'resources/templates/list') {
      const live = await fetchLiveRegistry();
      const resourceTemplates =
        live && Array.isArray(live.resourceTemplates)
          ? live.resourceTemplates
          : staticManifest.resourceTemplates ?? [];
      sendResult(id, { resourceTemplates });
      return;
    }

    if (method === 'resources/read') {
      const uri = params.uri;
      if (typeof uri !== 'string' || uri.trim().length === 0) {
        sendError(id, -32602, 'Invalid params: uri must be a non-empty string');
        return;
      }
      const session = readSession(dataDir);
      if (!session) {
        sendError(id, -32002, 'Premiere Pro with Texther is not running');
        return;
      }
      try {
        const resp = await httpRequestLocal(
          session,
          'GET',
          `/v1/mcp/resource?uri=${encodeURIComponent(uri)}`,
          undefined,
          15000,
        );
        if (resp.status === 200 && resp.json) {
          if (resp.json.error) {
            sendError(id, -32002, String(resp.json.error.message || 'Resource read failed'), resp.json.error);
          } else {
            sendResult(id, resp.json);
          }
          return;
        }
        sendError(id, -32002, `Resource unavailable (HTTP ${resp.status})`);
      } catch (err) {
        sendError(id, -32002, `Premiere Pro with Texther is not running (${err instanceof Error ? err.message : String(err)})`);
      }
      return;
    }

    if (method === 'prompts/list') {
      const live = await fetchLiveRegistry();
      const prompts = live && Array.isArray(live.prompts) ? live.prompts : staticManifest.prompts ?? [];
      sendResult(id, { prompts });
      return;
    }

    if (method === 'prompts/get') {
      const promptName = params.name;
      if (typeof promptName !== 'string' || promptName.trim().length === 0) {
        sendError(id, -32602, 'Invalid params: prompt name must be a non-empty string');
        return;
      }
      const promptArgs = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
      const rendered = renderLocalPrompt(promptName, promptArgs);
      if (!rendered.ok) {
        sendError(id, -32602, rendered.message);
        return;
      }
      sendResult(id, rendered.result);
      return;
    }

    if (method === 'tools/call') {
      const toolName = params.name;
      if (typeof toolName !== 'string' || toolName.trim().length === 0) {
        sendError(id, -32602, 'Invalid params: tool name must be a non-empty string');
        return;
      }
      const toolArgs = params.arguments !== undefined ? params.arguments : {};
      if (typeof toolArgs !== 'object' || toolArgs === null || Array.isArray(toolArgs)) {
        sendError(id, -32602, 'Invalid params: arguments must be an object');
        return;
      }

      const session = readSession(dataDir);
      if (!session) {
        sendResult(
          id,
          makeToolError(
            'TEXTHER_NOT_RUNNING',
            'Premiere Pro with Texther is not running. Open Premiere Pro (the Texther panel or background extension starts automatically).',
            'Open Adobe Premiere Pro so the Texther extension can connect.',
          ),
        );
        return;
      }

      callCounter += 1;
      const callId = `mcp_${process.pid}_${callCounter}_${Date.now()}`;
      const progressToken =
        params._meta && typeof params._meta === 'object' ? params._meta.progressToken : undefined;

      if (hasId) activeCallsByRequestId.set(String(id), callId);
      if (progressToken !== undefined) progressTokensByCallId.set(callId, progressToken);

      const waitTimeoutSec =
        typeof toolArgs.waitTimeoutSec === 'number' && Number.isFinite(toolArgs.waitTimeoutSec)
          ? Math.min(600, Math.max(1, toolArgs.waitTimeoutSec))
          : 110;

      try {
        // Ensure WS is attached before dispatching so early progress events are received
        await wsClient.ensureConnected(session);

        const resp = await httpRequestLocal(
          session,
          'POST',
          '/v1/mcp/call',
          {
            callId,
            client: clientInfo,
            tool: toolName,
            arguments: toolArgs,
            waitTimeoutSec,
          },
          (waitTimeoutSec + 10) * 1000,
        );

        if (resp.status === 503) {
          sendResult(
            id,
            makeToolError(
              'TEXTHER_NOT_RUNNING',
              'Premiere Pro with Texther is not running. Open Premiere Pro (the Texther panel or background extension starts automatically).',
              'Open Adobe Premiere Pro so the Texther extension can connect.',
            ),
          );
          return;
        }

        if (resp.status !== 200 || !resp.json) {
          sendResult(
            id,
            makeToolError('INTERNAL', `Texther helper returned HTTP ${resp.status}`, 'Check Texther helper logs.'),
          );
          return;
        }

        if (resp.json.error) {
          const e = resp.json.error;
          const code = typeof e.code === 'string' ? e.code : 'INTERNAL';
          const message = typeof e.message === 'string' ? e.message : 'Tool call failed';
          const hint = typeof e.hint === 'string' ? e.hint : undefined;
          const structuredContent = {
            error: {
              code,
              message,
              ...(hint ? { hint } : {}),
              ...(e.details ? { details: e.details } : {}),
            },
          };
          sendResult(id, {
            isError: true,
            content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
            structuredContent,
          });
          return;
        }

        const result = resp.json.result ?? {};
        if (result && typeof result === 'object' && Array.isArray(result.content)) {
          sendResult(id, result);
        } else {
          sendResult(id, {
            content: [{ type: 'text', text: JSON.stringify(result) }],
            structuredContent: result,
          });
        }
      } catch (err) {
        log('warn', `tools/call failed: ${err instanceof Error ? err.message : String(err)}`);
        sendResult(
          id,
          makeToolError(
            'TEXTHER_NOT_RUNNING',
            'Premiere Pro with Texther is not running. Open Premiere Pro (the Texther panel or background extension starts automatically).',
            'Open Adobe Premiere Pro so the Texther extension can connect.',
          ),
        );
      } finally {
        if (hasId) activeCallsByRequestId.delete(String(id));
        progressTokensByCallId.delete(callId);
      }
      return;
    }

    if (hasId) {
      sendError(id, -32601, `Method not found: ${method}`);
    }
  }

  let inputBuffer = Buffer.alloc(0);

  function processLine(lineBuf) {
    if (lineBuf.length > MAX_LINE_BYTES) {
      sendError(null, -32600, `Message exceeds maximum allowed size (${MAX_LINE_BYTES} bytes)`);
      return;
    }
    const line = lineBuf.toString('utf8').replace(/\r$/, '').trim();
    if (!line) return;

    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      sendError(null, -32700, 'Parse error: invalid JSON');
      return;
    }

    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0') {
      const id = msg && typeof msg === 'object' && 'id' in msg ? msg.id : null;
      sendError(id, -32600, 'Invalid Request: expected JSON-RPC 2.0 object');
      return;
    }

    void handleRequest(msg);
  }

  stdin.on('data', (chunk) => {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
    inputBuffer = Buffer.concat([inputBuffer, buf]);

    let nlIdx;
    while ((nlIdx = inputBuffer.indexOf(0x0a)) !== -1) {
      const lineBuf = inputBuffer.subarray(0, nlIdx);
      inputBuffer = inputBuffer.subarray(nlIdx + 1);
      processLine(lineBuf);
    }

    if (inputBuffer.length > MAX_LINE_BYTES) {
      sendError(null, -32600, `Message exceeds maximum allowed size (${MAX_LINE_BYTES} bytes)`);
      inputBuffer = Buffer.alloc(0);
    }
  });

  function shutdown() {
    if (closed) return;
    closed = true;
    wsClient.close();
  }

  stdin.on('end', () => {
    if (inputBuffer.length > 0) {
      processLine(inputBuffer);
      inputBuffer = Buffer.alloc(0);
    }
    shutdown();
    if (opts.exitOnEof !== false) {
      process.exit(0);
    }
  });

  stdin.on('close', () => {
    shutdown();
  });

  return { shutdown };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const cli = parseCliArgs(process.argv.slice(2));
  startDevRelay({
    dataDir: cli.dataDir,
    logLevel: cli.logLevel,
    clientNameOverride: cli.clientNameOverride,
    manifestPath: cli.manifestPath,
    exitOnEof: true,
  });
}
