// spec: MCP_INTEGRATION §3-§6 (Regression tests for __resources_read, busy refcounting, job progress$, wire.backend, persisted add_notes, V2+ caption track safety, panel-ready prompt handshake)
// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { bootBackgroundApp } from '../../src/background/main';
import { createCaptionService, renderCaptionSegmentPng } from '../../src/background/mcp/captions-service';
import { wireTranscriptToCore } from '../../src/background/mcp/handlers/captions';
import { createMcpRouter } from '../../src/background/mcp/router';
import { type BusyState } from '../../src/bridge/bus-events';
import { createMockBridge } from '../../src/bridge/index';
import { type MockScenario } from '../../src/bridge/mock/ppro-dom/index';
import podcastScenario from '../../src/bridge/mock/scenarios/podcast-2cam.json';
import { createSettingsStore } from '../../src/bridge/storage/settings-store';
import { createCaptionSet } from '../../src/core/captionset/model';
import { type NotebookSet } from '../../src/core/notes/model';

const jsxBundle = readFileSync(resolve(__dirname, '../../dist/cep/jsx/texther.jsx'), 'utf8');

describe('MCP & Background Sprint 1 fixes', () => {
  it('resolves __resources_read for all texther:// URIs after mcp.enabled + client approval', async () => {
    const bridge = await createMockBridge({
      bundleSource: jsxBundle,
      scenario: podcastScenario as unknown as MockScenario,
    });
    const settings = createSettingsStore(bridge.store, bridge.bus);
    await settings.load();

    const router = createMcpRouter({
      host: bridge.host,
      helper: bridge.helper,
      store: bridge.store,
      settings,
      fs: bridge.fs,
      paths: bridge.paths,
      bus: bridge.bus,
      promptApproval: async () => 'allow-always',
      promptDestructive: async () => true,
    });

    const client = { name: 'claude-code' };

    // Blocked when MCP disabled
    const disabled = await router.handleCall({
      callId: 'r0',
      client,
      tool: '__resources_read',
      arguments: { uri: 'texther://status' },
    });
    expect(disabled.isError).toBe(true);

    await settings.set('mcp.enabled', true);
    await settings.set('mcp.permission', 'edit');

    // 1. texther://status
    const statusRes = (await router.handleCall({
      callId: 'r1',
      client,
      tool: '__resources_read',
      arguments: { uri: 'texther://status' },
    })) as { isError?: boolean; contents?: { uri: string; mimeType: string; text: string }[] };
    expect(statusRes.isError).not.toBe(true);
    expect(statusRes.contents?.[0]?.uri).toBe('texther://status');
    expect(statusRes.contents?.[0]?.mimeType).toBe('application/json');
    expect(JSON.parse(statusRes.contents![0]!.text)['mcpPermission']).toBe('edit');

    // Populate transcript & caption set
    await router.handleCall({ callId: 'r2', client, tool: 'transcribe', arguments: { language: 'en' } });
    const created = await router.handleCall({
      callId: 'r3',
      client,
      tool: 'create_captions',
      arguments: {
        name: 'Res Test',
        language: 'en',
        source: { kind: 'segments', segments: [{ start: 0, end: 1.5, text: 'Hello resource' }] },
        render: false,
      },
    });
    const setId = String((created.structuredContent as Record<string, unknown>)['captionSetId']);

    // 2. texther://sequence/{seqId}/transcript
    const trRes = (await router.handleCall({
      callId: 'r4',
      client,
      tool: '__resources_read',
      arguments: { uri: 'texther://sequence/seq-podcast-main/transcript' },
    })) as { isError?: boolean; contents?: { uri: string; mimeType: string; text: string }[] };
    expect(trRes.isError).not.toBe(true);
    expect(trRes.contents?.[0]?.mimeType).toBe('text/plain');
    expect(trRes.contents?.[0]?.text.length).toBeGreaterThan(0);

    // 3. texther://captionset/{id}
    const csJson = (await router.handleCall({
      callId: 'r5',
      client,
      tool: '__resources_read',
      arguments: { uri: `texther://captionset/${setId}` },
    })) as { isError?: boolean; contents?: { uri: string; mimeType: string; text: string }[] };
    expect(csJson.isError).not.toBe(true);
    expect(csJson.contents?.[0]?.mimeType).toBe('application/json');
    expect(JSON.parse(csJson.contents![0]!.text)['id']).toBe(setId);

    // 4. texther://captionset/{id}.srt
    const csSrt = (await router.handleCall({
      callId: 'r6',
      client,
      tool: '__resources_read',
      arguments: { uri: `texther://captionset/${setId}.srt` },
    })) as { isError?: boolean; contents?: { uri: string; mimeType: string; text: string }[] };
    expect(csSrt.isError).not.toBe(true);
    expect(csSrt.contents?.[0]?.mimeType).toBe('text/plain');
    expect(csSrt.contents?.[0]?.text).toContain('Hello resource');
  });

  it('refcounts com.texther.busy across concurrent calls and wires job progress$ into McpJobState', async () => {
    const bridge = await createMockBridge({
      bundleSource: jsxBundle,
      scenario: podcastScenario as unknown as MockScenario,
    });
    const settings = createSettingsStore(bridge.store, bridge.bus);
    await settings.load();
    await settings.set('mcp.enabled', true);
    await settings.set('mcp.permission', 'edit');

    const busyEvents: BusyState[] = [];
    bridge.bus.on('com.texther.busy', (ev) => busyEvents.push(ev));

    let resolveFirst!: (v: { version: 1; language: string; model: 'fast'; durationSec: number; createdAt: string; segments: [] }) => void;
    let emitProgress!: (p: { progress: number; stage: string }) => void;

    vi.spyOn(bridge.helper, 'transcribe').mockImplementation(async () => ({
      jobId: 'fake-job-1',
      progress$: {
        subscribe(fn) {
          emitProgress = fn;
          return () => {};
        },
      },
      result: new Promise((res) => {
        resolveFirst = res;
      }),
      cancel: async () => {},
    }));

    const router = createMcpRouter({
      host: bridge.host,
      helper: bridge.helper,
      store: bridge.store,
      settings,
      fs: bridge.fs,
      paths: bridge.paths,
      bus: bridge.bus,
      promptApproval: async () => 'allow-always',
      promptDestructive: async () => true,
    });

    const client = { name: 'claude-code' };
    const asyncRes = await router.handleCall({
      callId: 'job-call-1',
      client,
      tool: 'transcribe',
      arguments: { wait: false, language: 'pl' },
    });
    const jobId = String((asyncRes.structuredContent as Record<string, unknown>)['jobId']);

    // Wait a tick for transcribe job to subscribe to progress$
    await new Promise((r) => setTimeout(r, 15));
    emitProgress({ progress: 0.42, stage: 'decoding' });
    expect(router.getJob(jobId)?.progress).toBeCloseTo(0.42);
    expect(router.getJob(jobId)?.stage).toBe('decoding');

    // Run a fast second call concurrently while transcribe is still running
    await router.handleCall({
      callId: 'fast-call-2',
      client,
      tool: 'list_sequences',
      arguments: {},
    });

    // Busy indicator MUST still be active after fast-call-2 finishes because job-call-1 is still running!
    expect(busyEvents[busyEvents.length - 1]?.active).toBe(true);

    // Finish job-call-1 -> now busy indicator clears to active: false
    resolveFirst({
      version: 1,
      language: 'pl',
      model: 'fast',
      durationSec: 5,
      createdAt: '2026-01-01T00:00:00Z',
      segments: [],
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(busyEvents[busyEvents.length - 1]?.active).toBe(false);
  });

  it('reads wire.backend and defaults missing createdAt/model in wireTranscriptToCore', () => {
    const core = wireTranscriptToCore(
      {
        version: 1,
        language: 'pl',
        model: undefined as unknown as 'fast',
        durationSec: 3,
        createdAt: '',
        backend: 'vulkan',
        segments: [{ id: 0, start: 0, end: 1, text: 'Cześć', words: [{ text: 'Cześć', start: 0, end: 1, p: 0.9 }] }],
      } as never,
      { sequenceId: 's1', sequenceName: 'Seq', projectKey: 'p', fps: 25, dropFrame: false },
    );
    expect(core.engine.backend).toBe('vulkan');
    expect(core.engine.model).toBe('fast');
    expect(core.createdAt.length).toBeGreaterThan(10);
  });

  it('persists add_notes to store and removes them on undo', async () => {
    const bridge = await createMockBridge({
      bundleSource: jsxBundle,
      scenario: podcastScenario as unknown as MockScenario,
    });
    const settings = createSettingsStore(bridge.store, bridge.bus);
    await settings.load();
    await settings.set('mcp.enabled', true);
    await settings.set('mcp.permission', 'edit');

    const router = createMcpRouter({
      host: bridge.host,
      helper: bridge.helper,
      store: bridge.store,
      settings,
      fs: bridge.fs,
      paths: bridge.paths,
      bus: bridge.bus,
      promptApproval: async () => 'allow-always',
      promptDestructive: async () => true,
    });

    const res = await router.handleCall({
      callId: 'note-1',
      client: { name: 'claude-code' },
      tool: 'add_notes',
      arguments: {
        notes: [{ text: 'Poprawić napisy', tcSec: 1.5, author: 'Mateusz' }],
        syncMarkers: true,
      },
    });
    expect(res.isError).not.toBe(true);

    const saved = await bridge.store.readJson<NotebookSet | null>('notes/seq-podcast-main.json', () => null);
    expect(saved).not.toBeNull();
    expect(saved!.notebooks[0]!.notes).toHaveLength(1);
    expect(saved!.notebooks[0]!.notes[0]!.text).toBe('Poprawić napisy');

    // Undo removes persisted note
    const entry = router.activityLog.list().find((e) => e.tool === 'add_notes');
    expect(entry?.undoable).toBe(true);
    await router.activityLog.undo(entry!.id);
    const afterUndo = await bridge.store.readJson<NotebookSet | null>('notes/seq-podcast-main.json', () => null);
    expect(afterUndo!.notebooks[0]!.notes).toHaveLength(0);
  });

  it('never overwrites V1 in captions-service when sequence has only 1 video track and passes sequenceId to clip.place', async () => {
    const singleTrackScenario: MockScenario = {
      ...(podcastScenario as unknown as MockScenario),
      sequences: [
        {
          ...(podcastScenario as unknown as MockScenario).sequences[0]!,
          videoTracks: [(podcastScenario as unknown as MockScenario).sequences[0]!.videoTracks[0]!],
        },
      ],
    };
    const bridge = await createMockBridge({
      bundleSource: jsxBundle,
      scenario: singleTrackScenario,
    });

    const callSpy = vi.spyOn(bridge.host, 'call');
    const svc = createCaptionService({
      store: bridge.store,
      host: bridge.host,
      fs: bridge.fs,
      paths: bridge.paths,
      bus: bridge.bus,
    });

    const set = createCaptionSet({
      name: 'Safe V2',
      projectKey: 'p',
      sequenceId: 'seq-podcast-main',
      language: 'en',
      createdBy: 'user',
      createdAt: new Date().toISOString(),
      segments: [{ id: 's1', start: 0, end: 2, text: 'Never touch V1' }],
    });

    const rendered = await svc.renderSet(set, { target: 'raster' });
    expect(rendered.summary.trackIndex).toBeGreaterThanOrEqual(1);

    const placeCall = callSpy.mock.calls.find(([m]) => m === 'clip.place');
    expect(placeCall).toBeDefined();
    expect((placeCall![1] as { sequenceId?: string; trackIndex: number }).sequenceId).toBe('seq-podcast-main');
    expect((placeCall![1] as { trackIndex: number }).trackIndex).toBeGreaterThanOrEqual(1);

    // V1 original clips remain intact
    const snap = await bridge.host.call('sequence.snapshot', { sequenceId: 'seq-podcast-main' });
    expect(snap.videoTracks[0]!.clips).toHaveLength(3);
  });

  it('replays buffered MCP approval prompt when closed panel emits com.texther.panel.ready and replies to mcp.state.request', async () => {
    const bridge = await createMockBridge({
      bundleSource: jsxBundle,
      scenario: podcastScenario as unknown as MockScenario,
    });

    const bg = await bootBackgroundApp(bridge, { approvalTimeoutMs: 5000 });
    await bg.settings.set('mcp.enabled', true);
    await bg.settings.set('mcp.permission', 'read');

    // Panel is NOT open yet -> first approval.request fires into the void
    const callPromise = bg.mcpRouter.handleCall({
      callId: 'late-panel-1',
      client: { name: 'late-client' },
      tool: 'texther_status',
      arguments: {},
    });

    await new Promise((r) => setTimeout(r, 20));

    // Now panel finishes booting, attaches listeners, and emits com.texther.panel.ready
    let receivedRequestId: string | null = null;
    const unsubReq = bridge.bus.on('com.texther.mcp.approval.request', (req) => {
      receivedRequestId = req.requestId;
      bridge.bus.emit('com.texther.mcp.approval.result', {
        requestId: req.requestId,
        decision: 'allow-always',
      });
    });

    let clientsBroadcast: string[] | null = null;
    const unsubClients = bridge.bus.on('com.texther.mcp.clients.changed', ({ clients }) => {
      clientsBroadcast = clients;
    });

    (bridge.bus.emit as (t: string, p: unknown) => void)('com.texther.panel.ready', {});

    const res = await callPromise;
    expect(receivedRequestId).not.toBeNull();
    expect(res.isError).not.toBe(true);

    // Now simulate panel requesting MCP state via com.texther.mcp.state.request
    clientsBroadcast = null;
    (bridge.bus.emit as (t: string, p: unknown) => void)('com.texther.mcp.state.request', {});
    expect(clientsBroadcast).toContain('late-client');

    unsubReq();
    unsubClients();
    bg.destroy();
  });

  it('renders styled caption text via Canvas 2D when available instead of MINIMAL_PNG', () => {
    const fakePng = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x00, 0x00, 0x07, 0x80, 0x00, 0x00, 0x04, 0x38, 0x08, 0x06, 0x00, 0x00, 0x00, 0xe8, 0xd3, 0xc1,
      0x43, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ]);
    const fakeDataUrl = `data:image/png;base64,${Buffer.from(fakePng).toString('base64')}`;
    const fillText = vi.fn();
    const strokeText = vi.fn();
    const origCreateElement = document.createElement.bind(document);
    const spy = vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => ({
            clearRect: vi.fn(),
            measureText: (t: string) => ({ width: t.length * 24 }),
            beginPath: vi.fn(),
            moveTo: vi.fn(),
            lineTo: vi.fn(),
            quadraticCurveTo: vi.fn(),
            closePath: vi.fn(),
            fill: vi.fn(),
            save: vi.fn(),
            restore: vi.fn(),
            fillText,
            strokeText,
            font: '',
            fillStyle: '',
            strokeStyle: '',
            lineWidth: 0,
            lineJoin: 'round',
            miterLimit: 2,
            textAlign: 'center',
            textBaseline: 'middle',
            shadowColor: '',
            shadowBlur: 0,
            shadowOffsetX: 0,
            shadowOffsetY: 0,
          }),
          toDataURL: () => fakeDataUrl,
        } as unknown as HTMLCanvasElement;
      }
      return origCreateElement(tag);
    }) as typeof document.createElement);

    try {
      const bytes = renderCaptionSegmentPng('Zażółć gęślą jaźń', { settings: {} }, 1920, 1080);
      expect(fillText).toHaveBeenCalledWith('Zażółć gęślą jaźń', 960, expect.any(Number));
      expect(strokeText).toHaveBeenCalledWith('Zażółć gęślą jaźń', 960, expect.any(Number));
      expect(Array.from(bytes)).toEqual(Array.from(fakePng));
    } finally {
      spy.mockRestore();
    }
  });
});
