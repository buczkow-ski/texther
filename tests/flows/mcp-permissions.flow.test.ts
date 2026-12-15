// spec: MCP_INTEGRATION §4, §9 (MCP governance: off-by-default, approval, read/edit/full, allowFrames, path allowlist, destructive confirm, async wait=false)
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createMcpRouter } from '../../src/background/mcp/router';
import { createMockBridge } from '../../src/bridge/index';
import { type MockScenario } from '../../src/bridge/mock/ppro-dom/index';
import podcastScenario from '../../src/bridge/mock/scenarios/podcast-2cam.json';
import { createSettingsStore } from '../../src/bridge/storage/settings-store';

const jsxBundle = readFileSync(resolve(__dirname, '../../dist/cep/jsx/texther.jsx'), 'utf8');

describe('MCP permissions & security gates', () => {
  it('enforces off-by-default, approval, permission hierarchy, frame gate, destructive confirmation, and export path allow-list', async () => {
    const bridge = await createMockBridge({
      bundleSource: jsxBundle,
      scenario: podcastScenario as unknown as MockScenario,
    });
    const settings = createSettingsStore(bridge.store, bridge.bus);
    await settings.load();

    let approveDecision: 'deny' | 'allow-always' = 'deny';
    const destructiveDecision = false;
    const promptApproval = vi.fn(async () => approveDecision);
    const promptDestructive = vi.fn(async () => destructiveDecision);

    const router = createMcpRouter({
      host: bridge.host,
      helper: bridge.helper,
      store: bridge.store,
      settings,
      fs: bridge.fs,
      paths: bridge.paths,
      bus: bridge.bus,
      promptApproval,
      promptDestructive,
    });

    const client = { name: 'test-agent' };

    // 1. Off by default -> NOT_ENABLED
    const offRes = await router.handleCall({ callId: 'g1', client, tool: 'texther_status', arguments: {} });
    expect(offRes.isError).toBe(true);
    expect((offRes.structuredContent['error'] as { code: string }).code).toBe('NOT_ENABLED');

    // 2. Enabled, user denies -> NOT_APPROVED
    await settings.set('mcp.enabled', true);
    const denyRes = await router.handleCall({ callId: 'g2', client, tool: 'texther_status', arguments: {} });
    expect(denyRes.isError).toBe(true);
    expect((denyRes.structuredContent['error'] as { code: string }).code).toBe('NOT_APPROVED');

    // 3. Approve client under 'read' permission
    approveDecision = 'allow-always';
    await settings.set('mcp.permission', 'read');
    const okRead = await router.handleCall({ callId: 'g3', client, tool: 'texther_status', arguments: {} });
    expect(okRead.isError).not.toBe(true);

    // 4. 'read' blocks 'edit' tool (set_playhead)
    const blockedEdit = await router.handleCall({
      callId: 'g4',
      client,
      tool: 'set_playhead',
      arguments: { timeSec: 1.5 },
    });
    expect(blockedEdit.isError).toBe(true);
    expect((blockedEdit.structuredContent['error'] as { code: string }).code).toBe('PERMISSION_DENIED');

    // 5. get_frame blocked while allowFrames is false
    const blockedFrame = await router.handleCall({ callId: 'g5', client, tool: 'get_frame', arguments: {} });
    expect(blockedFrame.isError).toBe(true);
    expect((blockedFrame.structuredContent['error'] as { code: string }).code).toBe('PERMISSION_DENIED');

    // 6. Raise to 'full' + confirmDestructive=true, user declines cut_silence -> USER_DECLINED
    await settings.set('mcp.permission', 'full');
    await settings.set('mcp.confirmDestructive', true);
    const declinedCut = await router.handleCall({
      callId: 'g6',
      client,
      tool: 'cut_silence',
      arguments: { mode: 'apply', workOnCopy: false },
    });
    expect(declinedCut.isError).toBe(true);
    expect((declinedCut.structuredContent['error'] as { code: string }).code).toBe('USER_DECLINED');
    expect(promptDestructive).toHaveBeenCalledTimes(1);

    // 7. Export path outside project & cache rejected with PATH_NOT_ALLOWED
    const created = await router.handleCall({
      callId: 'g7',
      client,
      tool: 'create_captions',
      arguments: {
        name: 'Test',
        language: 'en',
        source: { kind: 'segments', segments: [{ start: 0, end: 1, text: 'Hi' }] },
        render: false,
      },
    });
    const setId = String((created.structuredContent as Record<string, unknown>)['captionSetId']);
    const badPath = await router.handleCall({
      callId: 'g8',
      client,
      tool: 'export_captions',
      arguments: { captionSetId: setId, format: 'srt', path: '/etc/evil.srt' },
    });
    expect(badPath.isError).toBe(true);
    expect((badPath.structuredContent['error'] as { code: string }).code).toBe('PATH_NOT_ALLOWED');

    // 8. wait=false returns running jobId pollable via get_job
    const asyncRes = await router.handleCall({
      callId: 'g9',
      client,
      tool: 'transcribe',
      arguments: { wait: false, language: 'en' },
    });
    expect(asyncRes.isError).not.toBe(true);
    const asyncPayload = asyncRes.structuredContent as Record<string, unknown>;
    expect(asyncPayload['status']).toBe('running');
    const jobId = String(asyncPayload['jobId']);
    const jobStatus = await router.handleCall({ callId: 'g10', client, tool: 'get_job', arguments: { jobId } });
    expect(jobStatus.isError).not.toBe(true);
  });
});
