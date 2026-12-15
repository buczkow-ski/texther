// spec: MCP_INTEGRATION §5, §6, §9 (End-to-end MCP Captions lifecycle, revision conflict, diff render, Undo)
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMcpRouter } from '../../src/background/mcp/router';
import { createMockBridge } from '../../src/bridge/index';
import { type MockScenario } from '../../src/bridge/mock/ppro-dom/index';
import podcastScenario from '../../src/bridge/mock/scenarios/podcast-2cam.json';
import { createSettingsStore } from '../../src/bridge/storage/settings-store';
import { type McpToolResult } from '../../src/background/mcp/handlers/read';

const jsxBundle = readFileSync(resolve(__dirname, '../../dist/cep/jsx/texther.jsx'), 'utf8');

function asOk(res: McpToolResult): Record<string, unknown> {
  expect(res.isError).not.toBe(true);
  return res.structuredContent as Record<string, unknown>;
}

describe('MCP Captions end-to-end flow', () => {
  it('runs transcribe -> create_captions -> get_caption_set -> edit_captions -> REVISION_CONFLICT -> render -> export -> undo', async () => {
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

    const client = { name: 'claude-code', version: '1.0.0' };

    const status = asOk(await router.handleCall({ callId: 'c1', client, tool: 'texther_status', arguments: {} }));
    expect(status['mcpPermission']).toBe('edit');

    const tr = await router.handleCall({ callId: 'c2', client, tool: 'transcribe', arguments: { language: 'en' } });
    expect(tr.isError).not.toBe(true);

    const created = asOk(await router.handleCall({
      callId: 'c3',
      client,
      tool: 'create_captions',
      arguments: {
        name: 'EN Main',
        language: 'en',
        source: {
          kind: 'segments',
          segments: [
            { start: 0, end: 2, text: 'Hello world from Texther' },
            { start: 2.2, end: 4.5, text: 'Second caption line here' },
          ],
        },
        target: 'raster',
        render: true,
      },
    }));
    const captionSetId = String(created['captionSetId']);
    const rev1 = Number(created['revision']);
    expect(rev1).toBe(1);

    const fetched = asOk(await router.handleCall({
      callId: 'c4',
      client,
      tool: 'get_caption_set',
      arguments: { captionSetId },
    }));
    const segs = fetched['segments'] as { id: string; text: string }[];
    expect(segs.length).toBe(2);

    const edited = asOk(await router.handleCall({
      callId: 'c5',
      client,
      tool: 'edit_captions',
      arguments: {
        captionSetId,
        expectedRevision: rev1,
        ops: [{ op: 'set_text', segmentId: segs[0]!.id, text: 'Hello Premiere Pro!' }],
        render: true,
      },
    }));
    expect(edited['revision']).toBe(2);

    // Stale expectedRevision must return REVISION_CONFLICT
    const conflict = await router.handleCall({
      callId: 'c6',
      client,
      tool: 'edit_captions',
      arguments: {
        captionSetId,
        expectedRevision: rev1,
        ops: [{ op: 'set_text', segmentId: segs[0]!.id, text: 'Stale edit' }],
      },
    });
    expect(conflict.isError).toBe(true);
    const errObj = conflict.structuredContent['error'] as { code: string };
    expect(errObj.code).toBe('REVISION_CONFLICT');

    // Export SRT inline
    const exp = asOk(await router.handleCall({
      callId: 'c7',
      client,
      tool: 'export_captions',
      arguments: { captionSetId, format: 'srt' },
    }));
    expect(String(exp['content'])).toContain('Hello Premiere Pro!');

    // Undo the edit via Activity Log
    const log = router.activityLog.list();
    const editEntry = [...log].reverse().find((e) => e.tool === 'edit_captions' && e.ok && e.undoable);
    expect(editEntry).toBeDefined();
    await router.activityLog.undo(editEntry!.id);

    const afterUndo = await router.captions.getSet(captionSetId);
    expect(afterUndo?.segments[0]?.text).toBe('Hello world from Texther');
  });
});
