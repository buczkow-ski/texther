// spec: ARCHITECTURE §4.2-§4.7, PLAN Phase 2
import * as http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { createMockHelperServer } from '../../scripts/mock-helper-server.mjs';
import { NodeHelperClient } from '../../src/bridge/node/helper-client-node';

function rawHttpRequest(opts: {
  port: number;
  path: string;
  method?: string;
  headers?: Record<string, string>;
}): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: opts.port,
        path: opts.path,
        method: opts.method ?? 'GET',
        headers: opts.headers,
      },
      (res) => {
        let body = '';
        res.on('data', (c) => (body += String(c)));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

describe('ARCHITECTURE §4 helper HTTP/WS security & job protocol', () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  it('enforces 401 without token, 421 on bad Host, 403 on foreign Origin, and WS subprotocol auth', async () => {
    const srv = createMockHelperServer({ jobStepDelayMs: 25, maxLru: 2 });
    const { port, token } = await srv.listen(0);
    cleanups.push(() => srv.close());

    // Unauthenticated ping succeeds
    const ping = await rawHttpRequest({
      port,
      path: '/v1/ping',
      headers: { Host: `127.0.0.1:${port}` },
    });
    expect(ping.status).toBe(200);

    // 401 without token
    const noAuth = await rawHttpRequest({
      port,
      path: '/v1/health',
      headers: { Host: `127.0.0.1:${port}` },
    });
    expect(noAuth.status).toBe(401);

    // 421 on bad Host (DNS rebinding defence)
    const badHost = await rawHttpRequest({
      port,
      path: '/v1/health',
      headers: { Host: 'evil.example:80', Authorization: `Bearer ${token}` },
    });
    expect(badHost.status).toBe(421);

    // 403 on foreign Origin
    const badOrigin = await rawHttpRequest({
      port,
      path: '/v1/health',
      headers: {
        Host: `127.0.0.1:${port}`,
        Authorization: `Bearer ${token}`,
        Origin: 'https://evil.example',
      },
    });
    expect(badOrigin.status).toBe(403);

    // Real client connects WS with subprotocol auth (server echoes only texther.v1)
    const client = new NodeHelperClient({ port, token });
    cleanups.push(async () => client.disconnect());
    const wsRes = await client.connectEvents();
    expect(wsRes.selectedProtocol).toBe('texther.v1');

    const health = await client.health();
    expect(health.protocol).toBe(1);
    expect(health.name).toBe('TextherHelper');
  });

  it('runs job progress -> done, returns 409 before done, cancels within 500ms, and enforces LRU expiry', async () => {
    const srv = createMockHelperServer({ jobStepDelayMs: 35, maxLru: 2 });
    const { port, token } = await srv.listen(0);
    cleanups.push(() => srv.close());

    const client = new NodeHelperClient({ port, token });
    cleanups.push(async () => client.disconnect());
    await client.start();

    // Job 1: check 409 before done, then progress -> done
    const progressSeen: number[] = [];
    const job1 = await client.transcribe({
      audio: { kind: 'file', path: '/media/a.wav' },
      model: 'fast',
      language: 'en',
      task: 'transcribe',
      vad: { enabled: true, threshold: 0.5, minSpeechMs: 250, minSilenceMs: 100, speechPadMs: 30 },
      wordTimestamps: true,
      device: 'auto',
      emitPartial: true,
    });
    job1.progress$.subscribe((p) => progressSeen.push(p.progress));

    const earlyRes = await rawHttpRequest({
      port,
      path: `/v1/jobs/${job1.jobId}/result`,
      headers: { Host: `127.0.0.1:${port}`, Authorization: `Bearer ${token}` },
    });
    expect(earlyRes.status).toBe(409);

    const transcript = await job1.result;
    expect(transcript.segments[0]?.text).toBe('Hello Texther');
    expect(progressSeen.length).toBeGreaterThan(0);

    // Job cancellation completes within 500 ms
    const slowJob = await client.transcribe({
      audio: { kind: 'file', path: '/media/long.wav' },
      model: 'fast',
      language: 'en',
      task: 'transcribe',
      vad: { enabled: true, threshold: 0.5, minSpeechMs: 250, minSilenceMs: 100, speechPadMs: 30 },
      wordTimestamps: true,
      device: 'auto',
      emitPartial: false,
    });
    const t0 = Date.now();
    const cancelExpect = expect(slowJob.result).rejects.toMatchObject({ code: 'CANCELLED' });
    await slowJob.cancel();
    await cancelExpect;
    expect(Date.now() - t0).toBeLessThan(500);

    // LRU expiry (maxLru = 2): run 2 more jobs so job1's result is evicted
    const job2 = await client.peaks({ kind: 'file', path: '/media/a.wav' }, 20);
    await job2.result;
    const job3 = await client.peaks({ kind: 'file', path: '/media/b.wav' }, 20);
    await job3.result;

    const evicted = await rawHttpRequest({
      port,
      path: `/v1/jobs/${job1.jobId}/result`,
      headers: { Host: `127.0.0.1:${port}`, Authorization: `Bearer ${token}` },
    });
    expect(evicted.status).toBe(404);
  });
});
