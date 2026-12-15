// spec: ARCHITECTURE §4.2, §4.4, §8.1, MCP_INTEGRATION §3.2
// Real localhost HTTP/1.1 + RFC 6455 WebSocket mock helper server for protocol tests and dev mode.
import * as crypto from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import * as http from 'node:http';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_BODY_BYTES = 8 * 1024 * 1024;
const LRU_MAX_RESULTS = 16;

function constantTimeEqual(a, b) {
  const ba = Buffer.from(String(a), 'utf8');
  const bb = Buffer.from(String(b), 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function encodeWsTextFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

export function createMockHelperServer(opts = {}) {
  const token = opts.token ?? crypto.randomBytes(32).toString('hex');
  const jobStepDelayMs = opts.jobStepDelayMs ?? 30;
  const resultTtlMs = opts.resultTtlMs ?? 600000;
  const maxLru = opts.maxLru ?? LRU_MAX_RESULTS;
  const startedAt = new Date().toISOString();

  let actualPort = 0;
  let jobCounter = 0;
  const jobs = new Map();
  const resultLru = []; // oldest first: [{ jobId, storedAt, data }]
  const wsClients = new Set();

  // MCP broker state
  let mcpRegistry = null;
  const pendingMcpCalls = new Map(); // callId -> { resolve, timer }

  function healthPayload() {
    return {
      name: 'TextherHelper',
      version: '0.1.0',
      protocol: 1,
      pid: process.pid,
      startedAt,
      platform: process.platform === 'darwin' ? 'macos-arm64' : 'win-x64',
      backends: { cpu: true, vulkan: true, metal: process.platform === 'darwin', accelerate: process.platform === 'darwin' },
      gpus: [{ name: 'Mock GPU', backend: process.platform === 'darwin' ? 'metal' : 'vulkan', vramMB: 8192 }],
      whisper: { version: '1.7.6' },
      resident: false,
    };
  }

  function broadcast(event) {
    const frame = encodeWsTextFrame(JSON.stringify(event));
    for (const sock of [...wsClients]) {
      if (sock.destroyed) {
        wsClients.delete(sock);
        continue;
      }
      try {
        sock.write(frame);
      } catch {
        wsClients.delete(sock);
      }
    }
  }

  function storeResult(jobId, data) {
    const now = Date.now();
    resultLru.push({ jobId, storedAt: now, data });
    while (resultLru.length > maxLru) {
      resultLru.shift();
    }
  }

  function getResult(jobId) {
    const now = Date.now();
    for (let i = resultLru.length - 1; i >= 0; i--) {
      if (now - resultLru[i].storedAt > resultTtlMs) {
        resultLru.splice(i, 1);
      }
    }
    const found = resultLru.find((r) => r.jobId === jobId);
    return found ? found.data : undefined;
  }

  function sendJson(res, status, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
    });
    res.end(body);
  }

  function readBody(req) {
    return new Promise((resolveBody, rejectBody) => {
      const chunks = [];
      let total = 0;
      req.on('data', (chunk) => {
        total += chunk.length;
        if (total > MAX_BODY_BYTES) {
          rejectBody(new Error('PAYLOAD_TOO_LARGE'));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        const str = Buffer.concat(chunks).toString('utf8').trim();
        if (!str) {
          resolveBody({});
          return;
        }
        try {
          resolveBody(JSON.parse(str));
        } catch {
          rejectBody(new Error('INVALID_JSON'));
        }
      });
      req.on('error', rejectBody);
    });
  }

  function validateHostAndOrigin(req) {
    const hostHeader = String(req.headers['host'] || '');
    const allowedHosts = new Set([`127.0.0.1:${actualPort}`, `localhost:${actualPort}`]);
    if (!allowedHosts.has(hostHeader)) {
      return { ok: false, status: 421, code: 'FORBIDDEN', message: 'Invalid Host header' };
    }
    const origin = req.headers['origin'];
    if (origin !== undefined) {
      const originStr = String(origin);
      if (originStr !== 'null' && !originStr.startsWith('file://')) {
        return { ok: false, status: 403, code: 'FORBIDDEN', message: 'Foreign Origin rejected' };
      }
    }
    return { ok: true };
  }

  function checkAuth(req) {
    const auth = String(req.headers['authorization'] || '');
    if (!auth.startsWith('Bearer ')) return false;
    return constantTimeEqual(auth.slice(7), token);
  }

  function spawnJob(kind, computeFn, optsJob = {}) {
    jobCounter += 1;
    const jobId = `j_${jobCounter}`;
    const rec = {
      jobId,
      kind,
      state: 'running',
      progress: 0,
      stage: kind,
      cancelled: false,
      timer: null,
    };
    jobs.set(jobId, rec);

    const steps = optsJob.steps ?? 3;
    const stepDelay = optsJob.delayMs ?? jobStepDelayMs;
    let step = 0;

    const tick = () => {
      if (rec.cancelled) return;
      step += 1;
      if (step < steps) {
        rec.progress = step / steps;
        broadcast({ type: 'job.progress', jobId, progress: rec.progress, stage: kind, etaMs: (steps - step) * stepDelay });
        rec.timer = setTimeout(tick, stepDelay);
      } else {
        rec.progress = 1;
        rec.state = 'done';
        storeResult(jobId, computeFn());
        broadcast({ type: 'job.done', jobId });
      }
    };
    rec.timer = setTimeout(tick, stepDelay);
    return jobId;
  }

  const server = http.createServer(async (req, res) => {
    const guard = validateHostAndOrigin(req);
    if (!guard.ok) {
      sendJson(res, guard.status, { error: { code: guard.code, message: guard.message } });
      return;
    }

    const urlObj = new URL(req.url || '/', `http://127.0.0.1:${actualPort}`);
    const pathname = urlObj.pathname;
    const method = req.method || 'GET';

    // Unauthenticated ping
    if (method === 'GET' && pathname === '/v1/ping') {
      sendJson(res, 200, { ok: true });
      return;
    }

    if (!checkAuth(req)) {
      res.writeHead(401);
      res.end();
      return;
    }

    let body = {};
    if (method === 'POST' || method === 'PUT') {
      try {
        body = await readBody(req);
      } catch {
        sendJson(res, 400, { error: { code: 'BAD_REQUEST', message: 'Invalid request body' } });
        return;
      }
    }

    if (method === 'GET' && pathname === '/v1/health') {
      sendJson(res, 200, healthPayload());
      return;
    }
    if (method === 'POST' && pathname === '/v1/shutdown') {
      sendJson(res, 200, {});
      setTimeout(() => server.close(), 10);
      return;
    }
    if (method === 'GET' && pathname === '/v1/models') {
      sendJson(res, 200, [
        { id: 'whisper-large-v3-turbo-q5_0', file: 'ggml-large-v3-turbo-q5_0.bin', sizeBytes: 574000000, present: true, verified: true },
        { id: 'whisper-large-v3-q5_0', file: 'ggml-large-v3-q5_0.bin', sizeBytes: 1080000000, present: false, verified: 'unknown-hash' },
        { id: 'silero-vad-v5.1.2', file: 'ggml-silero-v5.1.2.bin', sizeBytes: 910000, present: true, verified: true },
      ]);
      return;
    }
    if (method === 'POST' && pathname === '/v1/models/download') {
      const jobId = spawnJob('model-download', () => ({ ok: true }));
      sendJson(res, 202, { jobId });
      return;
    }
    if (method === 'POST' && pathname === '/v1/models/import') {
      sendJson(res, 200, { id: body.id, file: 'imported.bin', sizeBytes: 1024, present: true, verified: 'unknown-hash', path: body.path });
      return;
    }
    if (method === 'DELETE' && pathname.startsWith('/v1/models/')) {
      sendJson(res, 200, {});
      return;
    }
    if (method === 'POST' && pathname === '/v1/media/probe') {
      sendJson(res, 200, { path: body.path, durationSec: 30, videoStreams: 1, audioStreams: 1, width: 1920, height: 1080, fps: 25, sampleRate: 48000, decodableBy: ['miniaudio'] });
      return;
    }
    if (method === 'POST' && pathname === '/v1/media/frame') {
      sendJson(res, 200, { path: body.outPath, width: body.maxWidth ?? 960, height: 540 });
      return;
    }
    if (method === 'POST' && pathname === '/v1/jobs/transcribe') {
      const jobId = spawnJob(
        'transcribe',
        () => ({
          version: 1,
          language: body.language === 'auto' ? 'en' : body.language || 'en',
          model: body.model || 'fast',
          durationSec: 4.5,
          createdAt: new Date().toISOString(),
          segments: [
            {
              id: 0,
              start: 0.2,
              end: 2.1,
              text: 'Hello Texther',
              words: [
                { text: 'Hello', start: 0.2, end: 0.9, p: 0.95 },
                { text: 'Texther', start: 1.0, end: 2.1, p: 0.97 },
              ],
            },
          ],
        }),
        { steps: body.slow ? 30 : 3, delayMs: body.slow ? 40 : jobStepDelayMs },
      );
      sendJson(res, 202, { jobId });
      return;
    }
    if (method === 'POST' && pathname === '/v1/jobs/silence') {
      const jobId = spawnJob('silence', () => ({
        durationSec: 10,
        noiseFloorDb: -54,
        thresholdDb: -38,
        ranges: [{ startSec: 2, endSec: 3.2, kind: 'silence', meanDb: -54, confidence: 0.95 }],
        envelope: { hopMs: 10, db: [-20, -55, -20] },
      }));
      sendJson(res, 202, { jobId });
      return;
    }
    if (method === 'POST' && pathname === '/v1/jobs/peaks') {
      const jobId = spawnJob('peaks', () => ({ peaks: [0.2, 0.8, 0.4], rms: [0.1, 0.5, 0.2] }));
      sendJson(res, 202, { jobId });
      return;
    }
    if (method === 'POST' && pathname === '/v1/jobs/track') {
      const jobId = spawnJob('track', () => ({
        fps: body.fps || 25,
        frames: [{ frame: 0, timeSec: 0, ok: true, confidence: 1, point: [0.5, 0.5] }],
      }));
      sendJson(res, 202, { jobId });
      return;
    }
    if (method === 'POST' && pathname === '/v1/jobs/render-audio') {
      const jobId = spawnJob('render-audio', () => ({ path: body.outPath }));
      sendJson(res, 202, { jobId });
      return;
    }
    if (method === 'POST' && pathname === '/v1/jobs/analyze-image') {
      const jobId = spawnJob('analyze-image', () => ({ x: 0.1, y: 0.1, w: 0.8, h: 0.8 }));
      sendJson(res, 202, { jobId });
      return;
    }

    const jobMatch = pathname.match(/^\/v1\/jobs\/([^/]+)(\/result|\/cancel)?$/);
    if (jobMatch) {
      const jid = decodeURIComponent(jobMatch[1]);
      const action = jobMatch[2] || '';
      const job = jobs.get(jid);
      if (!job) {
        sendJson(res, 404, { error: { code: 'NOT_FOUND', message: `Job not found: ${jid}` } });
        return;
      }
      if (method === 'GET' && action === '') {
        sendJson(res, 200, { jobId: job.jobId, kind: job.kind, state: job.state, progress: job.progress, stage: job.stage });
        return;
      }
      if (method === 'GET' && action === '/result') {
        if (job.state !== 'done') {
          sendJson(res, 409, { error: { code: 'BUSY', message: `Job ${jid} is ${job.state}, not done` } });
          return;
        }
        const resultData = getResult(jid);
        if (resultData === undefined) {
          sendJson(res, 404, { error: { code: 'NOT_FOUND', message: `Result expired for ${jid}` } });
          return;
        }
        sendJson(res, 200, resultData);
        return;
      }
      if (method === 'POST' && action === '/cancel') {
        if (job.state === 'running' || job.state === 'queued') {
          job.cancelled = true;
          job.state = 'cancelled';
          if (job.timer) clearTimeout(job.timer);
          broadcast({ type: 'job.cancelled', jobId: jid });
        }
        sendJson(res, 200, {});
        return;
      }
    }

    if (method === 'GET' && pathname === '/v1/clipboard/state') {
      sendJson(res, 200, { hasImage: false, formats: ['text/plain'] });
      return;
    }
    if (method === 'POST' && pathname === '/v1/clipboard/image') {
      sendJson(res, 404, { error: { code: 'NOT_FOUND', message: 'No image on clipboard' } });
      return;
    }
    if (method === 'PUT' && pathname === '/v1/hotkeys') {
      sendJson(res, 200, { registered: (body.bindings || []).map((b) => b.id), failed: [] });
      return;
    }
    if (method === 'PUT' && pathname === '/v1/smart-paste') {
      sendJson(res, 200, { active: Boolean(body.enabled) });
      return;
    }
    if (method === 'GET' && pathname === '/v1/focus') {
      sendJson(res, 200, { app: 'premiere', processName: 'Adobe Premiere Pro.exe', pid: 1000, since: startedAt, idleSec: 0 });
      return;
    }
    if (method === 'GET' && pathname === '/v1/fonts') {
      sendJson(res, 200, { families: [{ family: 'Montserrat', styles: ['Regular', 'Bold'] }, { family: 'Arial', styles: ['Regular'] }] });
      return;
    }
    if (method === 'POST' && pathname === '/v1/input/keystroke') {
      sendJson(res, 200, {});
      return;
    }
    if (method === 'GET' && pathname === '/v1/permissions') {
      sendJson(res, 200, { accessibility: 'not-required' });
      return;
    }
    if (method === 'POST' && pathname === '/v1/permissions/accessibility/prompt') {
      sendJson(res, 200, {});
      return;
    }
    if (method === 'POST' && pathname === '/v1/uri/register') {
      sendJson(res, 200, { registered: true });
      return;
    }
    if (method === 'POST' && pathname === '/v1/deeplink') {
      broadcast({ type: 'deeplink', url: String(body.url || '') });
      sendJson(res, 200, {});
      return;
    }
    if (method === 'POST' && pathname === '/v1/cs/request') {
      sendJson(res, 200, { executed: true, commands: ['cmd.edit.razor'] });
      return;
    }
    if (method === 'GET' && pathname === '/v1/cs/status') {
      sendJson(res, 200, { connected: false, commands: [] });
      return;
    }
    if (method === 'GET' && pathname === '/v1/cs/poll') {
      sendJson(res, 200, { requests: [] });
      return;
    }
    if (method === 'POST' && pathname === '/v1/cs/result') {
      sendJson(res, 200, {});
      return;
    }

    // ── MCP Broker routes (MCP_INTEGRATION §3.2) ──────────────────────
    if (method === 'PUT' && pathname === '/v1/mcp/registry') {
      mcpRegistry = body;
      broadcast({ type: 'mcp.registryChanged', registryVersion: Number(body.registryVersion || 1) });
      sendJson(res, 200, {});
      return;
    }
    if (method === 'GET' && pathname === '/v1/mcp/registry') {
      if (!mcpRegistry) {
        sendJson(res, 404, { error: { code: 'NOT_FOUND', message: 'No MCP registry registered' } });
        return;
      }
      sendJson(res, 200, mcpRegistry);
      return;
    }
    if (method === 'POST' && pathname === '/v1/mcp/call') {
      if (!mcpRegistry) {
        sendJson(res, 503, { error: { code: 'UNSUPPORTED', message: 'Texther is not connected to Premiere Pro' } });
        return;
      }
      const callId = String(body.callId || `mcp_${Date.now()}`);
      const waitSec = Math.min(600, Math.max(1, Number(body.waitTimeoutSec || 30)));
      const responsePromise = new Promise((resolveCall) => {
        const timer = setTimeout(() => {
          pendingMcpCalls.delete(callId);
          resolveCall({ error: { code: 'BUSY', message: 'MCP call timed out' } });
        }, (waitSec + 5) * 1000);
        pendingMcpCalls.set(callId, { resolve: resolveCall, timer });
      });
      broadcast({
        type: 'mcp.request',
        callId,
        client: body.client || { name: 'unknown' },
        tool: body.tool,
        arguments: body.arguments ?? {},
      });
      const out = await responsePromise;
      sendJson(res, 200, out);
      return;
    }
    if (method === 'POST' && pathname === '/v1/mcp/response') {
      const entry = pendingMcpCalls.get(body.callId);
      if (entry) {
        clearTimeout(entry.timer);
        pendingMcpCalls.delete(body.callId);
        entry.resolve({
          ...(body.result !== undefined ? { result: body.result } : {}),
          ...(body.error !== undefined ? { error: body.error } : {}),
        });
      }
      sendJson(res, 200, {});
      return;
    }
    if (method === 'POST' && pathname === '/v1/mcp/progress') {
      broadcast({
        type: 'mcp.progress',
        callId: body.callId,
        progress: Number(body.progress || 0),
        ...(body.total !== undefined ? { total: Number(body.total) } : {}),
        ...(body.message !== undefined ? { message: String(body.message) } : {}),
      });
      sendJson(res, 200, {});
      return;
    }
    if (method === 'POST' && pathname === '/v1/mcp/cancel') {
      broadcast({ type: 'mcp.cancel', callId: body.callId });
      sendJson(res, 200, {});
      return;
    }
    if (method === 'GET' && pathname === '/v1/mcp/resource') {
      if (!mcpRegistry) {
        sendJson(res, 503, { error: { code: 'UNSUPPORTED', message: 'Texther is not connected to Premiere Pro' } });
        return;
      }
      const uri = urlObj.searchParams.get('uri') || '';
      const callId = `res_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const responsePromise = new Promise((resolveCall) => {
        const timer = setTimeout(() => {
          pendingMcpCalls.delete(callId);
          resolveCall({ error: { code: 'BUSY', message: 'Resource read timed out' } });
        }, 15000);
        pendingMcpCalls.set(callId, { resolve: resolveCall, timer });
      });
      broadcast({
        type: 'mcp.request',
        callId,
        client: { name: 'mcp-resource' },
        tool: '__resource_read__',
        arguments: { uri },
      });
      const out = await responsePromise;
      sendJson(res, 200, out.result ?? out);
      return;
    }

    sendJson(res, 404, { error: { code: 'NOT_FOUND', message: `Unknown route: ${method} ${pathname}` } });
  });

  server.on('upgrade', (req, socket) => {
    const guard = validateHostAndOrigin(req);
    if (!guard.ok) {
      socket.write(`HTTP/1.1 ${guard.status} Rejected\r\n\r\n`);
      socket.destroy();
      return;
    }
    const urlObj = new URL(req.url || '/', `http://127.0.0.1:${actualPort}`);
    if (urlObj.pathname !== '/v1/events') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }
    // Token in query string is explicitly NOT accepted (ARCHITECTURE §4.2)
    if (urlObj.searchParams.has('token')) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    const protoHeader = String(req.headers['sec-websocket-protocol'] || '');
    const protos = protoHeader.split(',').map((s) => s.trim());
    const authProto = protos.find((p) => p.startsWith('auth.'));
    if (!protos.includes('texther.v1') || !authProto || !constantTimeEqual(authProto.slice(5), token)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    const key = String(req.headers['sec-websocket-key'] || '');
    const accept = crypto
      .createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');

    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        'Sec-WebSocket-Protocol: texther.v1',
        '',
        '',
      ].join('\r\n'),
    );

    wsClients.add(socket);
    socket.on('close', () => wsClients.delete(socket));
    socket.on('error', () => wsClients.delete(socket));
    socket.write(encodeWsTextFrame(JSON.stringify({ type: 'hello', health: healthPayload() })));
  });

  return {
    token,
    async listen(port = 0) {
      return new Promise((resolveListen) => {
        server.listen(port, '127.0.0.1', () => {
          const addr = server.address();
          actualPort = typeof addr === 'object' && addr ? addr.port : port;
          resolveListen({ port: actualPort, token });
        });
      });
    },
    async close() {
      for (const s of wsClients) s.destroy();
      wsClients.clear();
      for (const j of jobs.values()) {
        if (j.timer) clearTimeout(j.timer);
      }
      return new Promise((r) => server.close(() => r()));
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  const portIdx = args.indexOf('--port');
  const dataDirIdx = args.indexOf('--data-dir');
  const port = portIdx >= 0 ? Number(args[portIdx + 1]) : 47800;
  const dataDir = dataDirIdx >= 0 ? args[dataDirIdx + 1] : resolve(process.cwd(), '.texther-dev');
  const srv = createMockHelperServer();
  const info = await srv.listen(port);
  const runDir = join(dataDir, 'run');
  mkdirSync(runDir, { recursive: true });
  writeFileSync(
    join(runDir, 'session.json'),
    JSON.stringify({ port: info.port, token: info.token, pid: process.pid, protocol: 1, startedAt: new Date().toISOString() }, null, 2),
    'utf8',
  );
  console.log(`TEXTHER_READY ${JSON.stringify({ port: info.port, dataDir })}`);
}
