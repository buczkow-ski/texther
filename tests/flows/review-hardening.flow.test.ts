// spec: PLAN §7 Review Hardening Regression Suite (C1, C2, C3, C4, C5, C6, C7, C8, M1, M3)
// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bootBackgroundApp } from '../../src/background/main';
import { createMockBridge } from '../../src/bridge/index';
import { type MockScenario } from '../../src/bridge/mock/ppro-dom/index';
import podcastScenario from '../../src/bridge/mock/scenarios/podcast-2cam.json';
import { type TranscriptJson } from '../../src/core/transcript/schema';
import { mountPanelApp } from '../../src/panel/app';

const jsxBundle = readFileSync(resolve(__dirname, '../../dist/cep/jsx/texther.jsx'), 'utf8');

describe('Production wiring & security hardening (C1-C8, M1, M3)', () => {
  it('C1 & C2: boots background + panel over bus, registers 24 MCP tools, shows live approval modal, and completes broker call', async () => {
    const bridge = await createMockBridge({
      bundleSource: jsxBundle,
      scenario: podcastScenario as unknown as MockScenario,
    });
    bridge.env.uiLocale = 'pl_PL';
    const root = document.createElement('div');
    document.body.appendChild(root);

    const panel = await mountPanelApp({
      rootEl: root,
      host: bridge.host,
      helper: bridge.helper,
      store: bridge.store,
      fs: bridge.fs,
      paths: bridge.paths,
      bus: bridge.bus,
      platform: 'win',
      hostUiLocale: 'pl_PL',
    });

    const bg = await bootBackgroundApp(bridge, { approvalTimeoutMs: 5000 });
    await bg.settings.set('mcp.enabled', true);
    await bg.settings.set('mcp.permission', 'read');

    // C1: MCP registry registered with helper automatically
    const reg = bridge.mockHelper!.getRegisteredMcpRegistry();
    expect(reg).not.toBeNull();
    expect(reg!.tools.length).toBe(24);

    // C1 + C2: Broker emits mcp.request -> background asks panel -> panel opens approval modal -> click Allow -> broker gets response
    const respPromise = bridge.mockHelper!.invokeMcpFromBroker({
      callId: 'e2e-call-1',
      client: { name: 'claude-code', version: '1.0' },
      tool: 'texther_status',
      arguments: {},
    });

    // Wait a microtask for modal to mount in DOM, then click "Allow" (primary button)
    await new Promise((r) => setTimeout(r, 20));
    const allowBtn = document.querySelector('.tx-modal__footer .tx-btn--primary') as HTMLButtonElement | null;
    expect(allowBtn).not.toBeNull();
    allowBtn!.click();

    const brokerResp = await respPromise;
    const res = brokerResp.result as { isError?: boolean; structuredContent: Record<string, unknown> };
    expect(res.isError).not.toBe(true);
    expect(res.structuredContent['uiLanguage']).toBe('pl');

    // M1: Deep link routes through real parseDeepLink & opens panel tab
    const dl = await bg.dispatcher.handleDeepLink('texther://tool/scanner');
    expect(dl.ok).toBe(true);
    expect(panel.getLayout().panes[0]?.tab).toBe('scanner');

    bg.destroy();
    panel.destroy();
    root.remove();
  });

  it('C3, C4, C5, C6, C7, C8, M3: enforces read-only analyze, safe clone open, run_command permissions, path traversal, SRT allowlist, .prproj overwrite protection, and real censor scan', async () => {
    const bridge = await createMockBridge({
      bundleSource: jsxBundle,
      scenario: podcastScenario as unknown as MockScenario,
    });
    bridge.env.uiLocale = 'pl_PL';
    const bg = await bootBackgroundApp(bridge);
    await bg.settings.set('mcp.enabled', true);
    await bg.settings.set('mcp.permission', 'read');
    await bg.mcpRouter.approval.approve('claude-code', 'allow-always');

    const client = { name: 'claude-code' };
    const origSeq = (await bridge.host.call('sequence.active'))!;

    // C3: cut_silence mode='analyze' works under 'read' permission and does NOT clone or alter sequences
    const seqsBefore = (await bridge.host.call('project.listSequences')).length;
    const analyzeRes = await bg.mcpRouter.handleCall({
      callId: 'sec-1',
      client,
      tool: 'cut_silence',
      arguments: { mode: 'analyze' },
    });
    expect(analyzeRes.isError).not.toBe(true);
    expect((await bridge.host.call('project.listSequences')).length).toBe(seqsBefore);

    // C6: path traversal via captionSetId rejected
    const travRes = await bg.mcpRouter.handleCall({
      callId: 'sec-2',
      client,
      tool: 'get_caption_set',
      arguments: { captionSetId: '../settings' },
    });
    expect(travRes.isError).toBe(true);
    expect((travRes.structuredContent['error'] as { code: string }).code).toBe('INVALID_OP');

    // Raise to 'edit'
    await bg.settings.set('mcp.permission', 'edit');

    // C4: cut_silence mode='apply' with workOnCopy=true clones AND opens the clone, leaving original activeId changed to clone
    const applyCopy = await bg.mcpRouter.handleCall({
      callId: 'sec-3',
      client,
      tool: 'cut_silence',
      arguments: { mode: 'apply', workOnCopy: true },
    });
    expect(applyCopy.isError).not.toBe(true);
    const applyData = applyCopy.structuredContent as Record<string, unknown>;
    expect(applyData['sequenceId']).not.toBe(origSeq.sequenceId);

    // C5: run_command blocks 'full' destructive command under 'edit' permission
    const blockedFullCmd = await bg.mcpRouter.handleCall({
      callId: 'sec-4',
      client,
      tool: 'run_command',
      arguments: { commandId: 'texther.cutSilence' },
    });
    expect(blockedFullCmd.isError).toBe(true);
    expect((blockedFullCmd.structuredContent['error'] as { code: string }).code).toBe('PERMISSION_DENIED');

    // C5: unknown command returns NOT_FOUND
    const unknownCmd = await bg.mcpRouter.handleCall({
      callId: 'sec-5',
      client,
      tool: 'run_command',
      arguments: { commandId: 'nonexistent.command' },
    });
    expect(unknownCmd.isError).toBe(true);
    expect((unknownCmd.structuredContent['error'] as { code: string }).code).toBe('NOT_FOUND');

    // C7: create_captions with arbitrary SRT path rejected
    const badSrtRead = await bg.mcpRouter.handleCall({
      callId: 'sec-6',
      client,
      tool: 'create_captions',
      arguments: {
        name: 'Evil',
        language: 'en',
        source: { kind: 'srt', path: '/etc/passwd' },
        render: false,
      },
    });
    expect(badSrtRead.isError).toBe(true);
    expect((badSrtRead.structuredContent['error'] as { code: string }).code).toBe('PATH_NOT_ALLOWED');

    // C8: export_captions refuses .prproj extension & refuses overwriting existing files
    const created = await bg.mcpRouter.handleCall({
      callId: 'sec-7',
      client,
      tool: 'create_captions',
      arguments: {
        name: 'Safe',
        language: 'en',
        source: { kind: 'segments', segments: [{ start: 0, end: 1, text: 'Hello' }] },
        render: false,
      },
    });
    const setId = String((created.structuredContent as Record<string, unknown>)['captionSetId']);
    const proj = (await bridge.host.call('project.info'))!;
    const prprojOverwrite = await bg.mcpRouter.handleCall({
      callId: 'sec-8',
      client,
      tool: 'export_captions',
      arguments: { captionSetId: setId, format: 'srt', path: proj.path },
    });
    expect(prprojOverwrite.isError).toBe(true);
    expect((prprojOverwrite.structuredContent['error'] as { code: string }).code).toBe('PATH_NOT_ALLOWED');

    // M3: censor mode='scan' actually matches Polish profanity in saved transcript
    const activeSeq = (await bridge.host.call('sequence.active'))!;
    const plTr: TranscriptJson = {
      format: 'texther.transcript',
      version: 1,
      createdAt: '2026-01-01T00:00:00Z',
      engine: { name: 'whisper.cpp', version: '1.7', model: 'fast', vad: null, backend: 'cpu' },
      source: {
        kind: 'sequence',
        sequenceId: activeSeq.sequenceId,
        sequenceName: activeSeq.name,
        projectKey: 'p',
        range: { startSec: 0, endSec: 5 },
        tracks: [0],
        frameRate: { fps: 25, dropFrame: false },
      },
      language: 'pl',
      task: 'transcribe',
      durationSec: 5,
      words: [
        { i: 0, text: 'To', start: 0, end: 0.3, p: 0.99, seg: 0 },
        { i: 1, text: 'kurwa', start: 0.4, end: 0.9, p: 0.98, seg: 0 },
        { i: 2, text: 'działa', start: 1.0, end: 1.5, p: 0.99, seg: 0 },
      ],
      segments: [{ i: 0, start: 0, end: 1.5, text: 'To kurwa działa', firstWord: 0, lastWord: 2 }],
    };
    await bg.mcpRouter.captions.saveTranscript(activeSeq.sequenceId, plTr);

    const censorScan = await bg.mcpRouter.handleCall({
      callId: 'sec-9',
      client,
      tool: 'censor',
      arguments: { mode: 'scan', languages: ['pl'] },
    });
    expect(censorScan.isError).not.toBe(true);
    expect((censorScan.structuredContent as Record<string, unknown>)['hitCount']).toBe(1);

    bg.destroy();
  });
});
