// spec: MCP_INTEGRATION §3.1, §5 (All 24 MCP tools outputSchema conformance + B1/B2/B3/S1/S2/S3 regression tests)
// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { bootBackgroundApp } from '../../src/background/main';
import { createMockBridge } from '../../src/bridge/index';
import { type MockScenario } from '../../src/bridge/mock/ppro-dom/index';
import podcastScenario from '../../src/bridge/mock/scenarios/podcast-2cam.json';
import { ANIMATION_CATALOG } from '../../src/core/animation/catalog/index';
import { getMcpTool, MCP_TOOLS } from '../../src/core/mcp/tools';
import { formatValidationErrors, validateAgainstSchema } from '../../src/core/mcp/validate';
import { mountPanelApp } from '../../src/panel/app';

const jsxBundle = readFileSync(resolve(__dirname, '../../dist/cep/jsx/texther.jsx'), 'utf8');

function assertMatchesOutputSchema(toolName: string, structuredContent: Record<string, unknown>): void {
  const def = getMcpTool(toolName);
  expect(def, `Missing tool definition for ${toolName}`).toBeDefined();
  const check = validateAgainstSchema(structuredContent, def!.outputSchema, '$');
  if (!check.ok) {
    throw new Error(
      `Tool "${toolName}" structuredContent failed outputSchema:\n${formatValidationErrors(check.error)}\nPayload: ${JSON.stringify(structuredContent)}`,
    );
  }
}

describe('All 24 MCP tools outputSchema validation & B1/B2/B3/S1/S2/S3 regressions', () => {
  it('B1: validates structuredContent against declared outputSchema for ALL 24 MCP tools', async () => {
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
    await bg.settings.set('mcp.permission', 'full');
    await bg.settings.set('mcp.allowFrames', true);
    await bg.settings.set('mcp.confirmDestructive', false);
    await bg.mcpRouter.approval.approve('claude-code', 'allow-always');

    const client = { name: 'claude-code', version: '1.0' };
    const validatedTools = new Set<string>();

    const callAndCheck = async (tool: string, args: Record<string, unknown> = {}) => {
      const res = await bg.mcpRouter.handleCall({
        callId: `schema-${tool}-${validatedTools.size}`,
        client,
        tool,
        arguments: args,
      });
      if (res.isError) {
        throw new Error(`Tool "${tool}" returned unexpected error: ${JSON.stringify(res.structuredContent)}`);
      }
      assertMatchesOutputSchema(tool, res.structuredContent);
      validatedTools.add(tool);
      return res.structuredContent;
    };

    // 1. texther_status
    await callAndCheck('texther_status');
    // 2. list_sequences
    await callAndCheck('list_sequences');
    // 3. get_sequence
    await callAndCheck('get_sequence', { includeClips: true });
    // 11. transcribe (populates transcript for get_transcript + censor)
    await callAndCheck('transcribe', { language: 'pl', model: 'fast' });
    // 4. get_transcript
    await callAndCheck('get_transcript', { detail: 'segments' });
    // 12. create_captions
    const created = await callAndCheck('create_captions', {
      name: 'PL Main',
      language: 'pl',
      source: {
        kind: 'segments',
        segments: [
          { start: 0, end: 1.5, text: 'Cześć świecie!' },
          { start: 1.6, end: 3.0, text: 'To jest test.' },
        ],
      },
      render: true,
    });
    const captionSetId = String(created['captionSetId']);
    // 5. list_caption_sets
    await callAndCheck('list_caption_sets');
    // 6. get_caption_set
    const gotSet = await callAndCheck('get_caption_set', { captionSetId });
    const firstSegId = String((gotSet['segments'] as { id: string }[])[0]!.id);
    // 13. edit_captions
    await callAndCheck('edit_captions', {
      captionSetId,
      expectedRevision: Number(gotSet['revision']),
      ops: [{ op: 'set_text', segmentId: firstSegId, text: 'Cześć wszystkim!' }],
    });
    // 14. style_captions
    await callAndCheck('style_captions', {
      captionSetId,
      style: { preset: 'bold-pop', settings: { uppercase: true } },
    });
    // 15. render_captions
    await callAndCheck('render_captions', { captionSetId, forceFullRender: true });
    // 16. export_captions
    await callAndCheck('export_captions', { captionSetId, format: 'srt', returnInline: true });
    // 17. add_markers
    await callAndCheck('add_markers', {
      markers: [{ timeSec: 1.0, durationSec: 0.5, name: 'Intro', comment: 'Check pacing', color: 'orange' }],
    });
    // 7. list_markers
    await callAndCheck('list_markers');
    // 18. add_notes
    await callAndCheck('add_notes', {
      notes: [{ text: 'Poprawić kolor', tcSec: 2.0, author: 'Klient' }],
    });
    // 19. set_playhead
    await callAndCheck('set_playhead', { timeSec: 2.5 });
    // 10. get_frame
    await callAndCheck('get_frame', { timeSec: 2.5 });
    // 8. list_commands
    await callAndCheck('list_commands', { query: 'scanner' });
    // 21. run_command (B3: must actually open tab in panel and return ok: true!)
    const cmdRes = await callAndCheck('run_command', { commandId: 'texther.scanner' });
    expect(cmdRes['ok']).toBe(true);
    expect(panel.getLayout().panes[0]?.tab).toBe('scanner');
    // 20. apply_animation (explicit clipNodeIds from active sequence)
    const snap = await bridge.host.call('sequence.snapshot', {});
    const firstVideoClip = snap.videoTracks[0]?.clips[0];
    expect(firstVideoClip).toBeDefined();
    await callAndCheck('apply_animation', {
      animationId: ANIMATION_CATALOG[0]!.id,
      direction: 'in',
      frames: 10,
      clipNodeIds: [firstVideoClip!.ref.nodeId],
    });
    // 22. cut_silence (sync analyze + async wait:false to test get_job!)
    await callAndCheck('cut_silence', { mode: 'analyze' });
    const asyncCut = await callAndCheck('cut_silence', { mode: 'analyze', wait: false });
    const jobId = String(asyncCut['jobId']);
    // 9. get_job
    await callAndCheck('get_job', { jobId });
    // 23. censor (scan + apply with volume-dip & beep on non-dialogue track)
    await callAndCheck('censor', { mode: 'scan', languages: ['pl'] });
    await callAndCheck('censor', { mode: 'apply', languages: ['pl'], method: 'volume-dip', sound: 'beep', paddingMs: 40 });
    // 24. delete_caption_set
    await callAndCheck('delete_caption_set', { captionSetId, removeFromTimeline: true });

    // Every single one of the 24 registered MCP tools must have been exercised & schema-validated!
    const allToolNames = MCP_TOOLS.map((t) => t.name).sort();
    expect([...validatedTools].sort()).toEqual(allToolNames);
    expect(validatedTools.size).toBe(24);

    bg.destroy();
    panel.destroy();
    root.remove();
  });

  it('B2, S1, S2: executes commands exactly once across panel+background, blocks profanity lang traversal, and never overwrites A1 dialogue', async () => {
    const bridge = await createMockBridge({
      bundleSource: jsxBundle,
      scenario: podcastScenario as unknown as MockScenario,
    });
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
      hostUiLocale: 'en_US',
    });
    const bg = await bootBackgroundApp(bridge);
    await bg.settings.set('mcp.enabled', true);
    await bg.settings.set('mcp.permission', 'full');
    await bg.settings.set('mcp.confirmDestructive', false);
    await bg.mcpRouter.approval.approve('claude-code', 'allow-always');

    // B2: Emitting com.texther.command.run executes host project.save and helper keystroke EXACTLY ONCE (not twice!)
    const callSpy = vi.spyOn(bridge.host, 'call');
    const keySpy = vi.spyOn(bridge.helper, 'keystroke');
    bridge.bus.emit('com.texther.command.run', { commandId: 'tx.project.save', source: 'searchbar' });
    bridge.bus.emit('com.texther.command.run', { commandId: 'tx.seq.renderInOut', source: 'searchbar' });
    await new Promise((r) => setTimeout(r, 20));
    const saveCalls = callSpy.mock.calls.filter(([method]) => method === 'project.save');
    expect(saveCalls.length).toBe(1);
    expect(keySpy).toHaveBeenCalledTimes(1);

    // S1: Path traversal via censor languages is blocked at schema validation
    const badLang = await bg.mcpRouter.handleCall({
      callId: 's1-test',
      client: { name: 'claude-code' },
      tool: 'censor',
      arguments: { mode: 'scan', languages: ['../../../../etc/passwd'] },
    });
    expect(badLang.isError).toBe(true);
    expect((badLang.structuredContent['error'] as { code: string }).code).toBe('INVALID_OP');

    // S2: Censor apply never overwrites existing A1 dialogue clips
    const activeSeq = (await bridge.host.call('sequence.active'))!;
    const beforeSnap = await bridge.host.call('sequence.snapshot', { sequenceId: activeSeq.sequenceId });
    const a1ClipsBefore = beforeSnap.audioTracks[0]?.clips.map((c) => c.ref.nodeId) ?? [];
    await bg.mcpRouter.captions.saveTranscript(activeSeq.sequenceId, {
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
      words: [{ i: 0, text: 'kurwa', start: 1.0, end: 1.5, p: 0.99, seg: 0 }],
      segments: [{ i: 0, start: 1.0, end: 1.5, text: 'kurwa', firstWord: 0, lastWord: 0 }],
    });
    const censorApply = await bg.mcpRouter.handleCall({
      callId: 's2-test',
      client: { name: 'claude-code' },
      tool: 'censor',
      arguments: { mode: 'apply', languages: ['pl'], method: 'volume-dip', sound: 'beep', tracks: [0] },
    });
    expect(censorApply.isError).not.toBe(true);
    const afterSnap = await bridge.host.call('sequence.snapshot', { sequenceId: activeSeq.sequenceId });
    const a1ClipsAfter = afterSnap.audioTracks[0]?.clips.map((c) => c.ref.nodeId) ?? [];
    expect(a1ClipsAfter).toEqual(a1ClipsBefore);

    bg.destroy();
    panel.destroy();
    root.remove();
  });
});
