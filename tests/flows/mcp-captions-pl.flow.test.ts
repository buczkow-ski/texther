// spec: LOCALIZATION §5, MCP_INTEGRATION §9 (Polish release-blocking MCP Captions workflow)
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMcpRouter } from '../../src/background/mcp/router';
import { createMockBridge } from '../../src/bridge/index';
import { type MockScenario } from '../../src/bridge/mock/ppro-dom/index';
import reelsScenario from '../../src/bridge/mock/scenarios/reels-vertical.json';
import { createSettingsStore } from '../../src/bridge/storage/settings-store';
import { type TranscriptJson } from '../../src/core/transcript/schema';
import plVlogFixture from '../fixtures/transcripts/pl-vlog.json';
import { type McpToolResult } from '../../src/background/mcp/handlers/read';

const jsxBundle = readFileSync(resolve(__dirname, '../../dist/cep/jsx/texther.jsx'), 'utf8');

function asOk(res: McpToolResult): Record<string, unknown> {
  expect(res.isError).not.toBe(true);
  return res.structuredContent as Record<string, unknown>;
}

describe('Polish MCP Captions end-to-end flow (pl-PL)', () => {
  it('preserves Polish diacritics, sierotki wrapping, timing-preserving proofread, and translation duplication', async () => {
    const bridge = await createMockBridge({
      bundleSource: jsxBundle,
      scenario: reelsScenario as unknown as MockScenario,
    });
    const settings = createSettingsStore(bridge.store, bridge.bus);
    await settings.load();
    await settings.set('ui.language', 'pl');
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
      hostUiLocale: 'pl_PL',
      promptApproval: async () => 'allow-always',
      promptDestructive: async () => true,
    });

    const client = { name: 'claude-code' };
    const active = await bridge.host.call('sequence.active');
    expect(active).not.toBeNull();
    await router.captions.saveTranscript(active!.sequenceId, plVlogFixture as unknown as TranscriptJson);

    const status = asOk(await router.handleCall({ callId: 'p1', client, tool: 'texther_status', arguments: {} }));
    expect(status['uiLanguage']).toBe('pl');

    const created = asOk(await router.handleCall({
      callId: 'p2',
      client,
      tool: 'create_captions',
      arguments: {
        name: 'Napisy PL',
        language: 'pl',
        source: { kind: 'transcript' },
        format: { maxCharsPerLine: 28, maxLines: 2 },
        target: 'raster',
        render: true,
      },
    }));
    const plSetId = String(created['captionSetId']);
    const plSet = await router.captions.getSet(plSetId);
    expect(plSet).not.toBeNull();
    expect(plSet!.segments.length).toBeGreaterThan(0);

    // Check no line ends with an orphan Polish single-letter preposition/conjunction
    for (const seg of plSet!.segments) {
      const lines = seg.text.split('\n');
      if (lines.length > 1) {
        expect(lines[0]!).not.toMatch(/(?:^|\s)[aiouwzAIOUWZ]$/u);
      }
    }

    // Proofread Polish punctuation & diacritics
    const seg0 = plSet!.segments[0]!;
    const edited = await router.handleCall({
      callId: 'p3',
      client,
      tool: 'edit_captions',
      arguments: {
        captionSetId: plSetId,
        expectedRevision: plSet!.revision,
        ops: [{ op: 'set_text', segmentId: seg0.id, text: 'Zażółć gęślą jaźń!' }],
        render: true,
      },
    });
    expect(edited.isError).not.toBe(true);

    // Duplicate captionSet for EN translation keeping timing
    const dup = asOk(await router.handleCall({
      callId: 'p4',
      client,
      tool: 'create_captions',
      arguments: {
        name: 'Captions EN (translated)',
        language: 'en',
        source: { kind: 'captionSet', captionSetId: plSetId, keepTiming: true },
        target: 'raster',
        render: true,
      },
    }));
    const enSet = await router.captions.getSet(String(dup['captionSetId']));
    expect(enSet?.segments.length).toBe(plSet!.segments.length);
    expect(enSet?.segments[0]?.start).toBe(seg0.start);

    // Export UTF-8 BOM SRT verifying Polish diacritics intact
    const exported = asOk(await router.handleCall({
      callId: 'p5',
      client,
      tool: 'export_captions',
      arguments: { captionSetId: plSetId, format: 'srt' },
    }));
    const srt = String(exported['content']);
    expect(srt.startsWith('\uFEFF')).toBe(true);
    expect(srt).toContain('Zażółć gęślą jaźń!');
  });
});
