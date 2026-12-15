// spec: MCP_INTEGRATION §3.1, §5, §5.1, §5.2, §9, PLAN Phase 19
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MCP_TOOL_ERROR_CODES,
  mcpToolError,
} from '../../../src/core/mcp/errors';
import {
  buildMcpManifest,
  MCP_PROMPTS,
  MCP_RESOURCE_TEMPLATES,
  MCP_RESOURCES,
  MCP_SERVER_INSTRUCTIONS,
  MCP_TOOLS,
  renderMcpPrompt,
  resolveEffectiveToolPermission,
} from '../../../src/core/mcp/tools';
import {
  formatValidationErrors,
  validateToolInput,
} from '../../../src/core/mcp/validate';
import {
  isSupportedProtocolVersion,
  MCP_LATEST_VERSION,
  MCP_SUPPORTED_VERSIONS,
  negotiateProtocolVersion,
} from '../../../src/core/mcp/versions';

const EXPECTED_24_TOOLS = [
  'texther_status',
  'list_sequences',
  'get_sequence',
  'get_transcript',
  'list_caption_sets',
  'get_caption_set',
  'list_markers',
  'list_commands',
  'get_job',
  'get_frame',
  'transcribe',
  'create_captions',
  'edit_captions',
  'style_captions',
  'render_captions',
  'export_captions',
  'add_markers',
  'add_notes',
  'set_playhead',
  'apply_animation',
  'run_command',
  'cut_silence',
  'censor',
  'delete_caption_set',
] as const;

describe('MCP_INTEGRATION §3.1 versions & error codes', () => {
  it('negotiates supported protocol versions and falls back to latest', () => {
    expect(MCP_SUPPORTED_VERSIONS).toEqual(['2025-06-18', '2025-03-26']);
    expect(isSupportedProtocolVersion('2025-06-18')).toBe(true);
    expect(isSupportedProtocolVersion('2025-03-26')).toBe(true);
    expect(isSupportedProtocolVersion('2024-11-05')).toBe(false);

    expect(negotiateProtocolVersion('2025-03-26')).toBe('2025-03-26');
    expect(negotiateProtocolVersion('2025-06-18')).toBe('2025-06-18');
    expect(negotiateProtocolVersion('2099-01-01')).toBe(MCP_LATEST_VERSION);
    expect(negotiateProtocolVersion(undefined)).toBe(MCP_LATEST_VERSION);
  });

  it('defines all 18 exhaustive MCP tool error codes and formats mcpToolError cleanly', () => {
    expect(MCP_TOOL_ERROR_CODES).toHaveLength(18);
    const errRes = mcpToolError('REVISION_CONFLICT', 'Caption set changed', undefined, { currentRevision: 5 });
    expect(errRes.isError).toBe(true);
    expect(errRes.structuredContent.error.code).toBe('REVISION_CONFLICT');
    expect(errRes.structuredContent.error.hint).toBeTruthy();
    expect(JSON.parse(errRes.content[0].text)).toEqual(errRes.structuredContent);
  });
});

describe('MCP_INTEGRATION §5 tool catalogue, resources, prompts & manifest parity', () => {
  it('defines all 24 MCP tools with unique names, schemas, permissions, and annotations', () => {
    expect(MCP_TOOLS).toHaveLength(24);
    expect(MCP_TOOLS.map((t) => t.name)).toEqual([...EXPECTED_24_TOOLS]);

    for (const tool of MCP_TOOLS) {
      expect(tool.title.length).toBeGreaterThan(0);
      expect(tool.description.length).toBeGreaterThan(0);
      expect(['read', 'edit', 'full']).toContain(tool.permission);
      expect(tool.annotations.openWorldHint).toBe(false);
      expect(typeof tool.annotations.readOnlyHint).toBe('boolean');
      expect(typeof tool.annotations.destructiveHint).toBe('boolean');
      expect(typeof tool.annotations.idempotentHint).toBe('boolean');
      expect(tool.inputSchema.type).toBe('object');
      expect(tool.outputSchema).toBeDefined();
    }

    const getFrame = MCP_TOOLS.find((t) => t.name === 'get_frame')!;
    expect(getFrame.requiresFrames).toBe(true);

    // Dynamic permission resolution for cut_silence & censor
    const cutSilence = MCP_TOOLS.find((t) => t.name === 'cut_silence')!;
    expect(resolveEffectiveToolPermission(cutSilence, { mode: 'analyze' }).permission).toBe('read');
    expect(resolveEffectiveToolPermission(cutSilence, { mode: 'apply', workOnCopy: true }).permission).toBe('edit');
    expect(resolveEffectiveToolPermission(cutSilence, { mode: 'apply', workOnCopy: false })).toEqual({
      permission: 'full',
      destructive: true,
    });

    const censor = MCP_TOOLS.find((t) => t.name === 'censor')!;
    expect(resolveEffectiveToolPermission(censor, { mode: 'scan' }).permission).toBe('read');
    expect(resolveEffectiveToolPermission(censor, { mode: 'apply' })).toEqual({
      permission: 'full',
      destructive: true,
    });
  });

  it('defines static instructions (< 1500 chars), resources, resource templates, and all 4 prompts', () => {
    expect(MCP_SERVER_INSTRUCTIONS.length).toBeGreaterThan(100);
    expect(MCP_SERVER_INSTRUCTIONS.length).toBeLessThan(1500);
    expect(MCP_SERVER_INSTRUCTIONS).toContain('texther_status');
    expect(MCP_SERVER_INSTRUCTIONS).toContain('expectedRevision');
    expect(MCP_SERVER_INSTRUCTIONS).toContain('uiLanguage');

    expect(MCP_RESOURCES.map((r) => r.uri)).toContain('texther://status');
    expect(MCP_RESOURCE_TEMPLATES.map((t) => t.uriTemplate)).toEqual([
      'texther://sequence/{sequenceId}/transcript',
      'texther://captionset/{captionSetId}',
      'texther://captionset/{captionSetId}.srt',
    ]);

    expect(MCP_PROMPTS.map((p) => p.name)).toEqual([
      'caption_sequence',
      'proofread_captions',
      'translate_captions',
      'shorten_captions',
    ]);

    const p1 = renderMcpPrompt('caption_sequence', { language: 'pl', style: 'karaoke' });
    expect(p1.ok).toBe(true);
    if (p1.ok) expect(p1.value.messages[0]?.content.text).toContain('pl');

    const missing = renderMcpPrompt('proofread_captions', {});
    expect(missing.ok).toBe(false);

    const translate = renderMcpPrompt('translate_captions', { captionSetId: 'cs_1', targetLanguage: 'en' });
    expect(translate.ok).toBe(true);
  });

  it('matches the generated static manifest dist/cep/mcp/tools.json exactly', () => {
    const root = resolve(__dirname, '..', '..', '..');
    const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as { version: string };
    const manifestPath = resolve(root, 'dist/cep/mcp/tools.json');
    const onDisk = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const generated = buildMcpManifest(pkg.version, 1);

    expect(onDisk).toEqual(generated);
  });
});

describe('MCP_INTEGRATION §5.1 validator across all 24 tools', () => {
  const validAndInvalidCases: Record<
    (typeof EXPECTED_24_TOOLS)[number],
    { valid: Record<string, unknown>; invalid: Record<string, unknown>; expectedPathFragment: string }
  > = {
    texther_status: { valid: {}, invalid: { unknownField: 1 }, expectedPathFragment: '$.unknownField' },
    list_sequences: { valid: { offset: 0, limit: 50 }, invalid: { limit: 5000 }, expectedPathFragment: '$.limit' },
    get_sequence: { valid: { includeClips: true }, invalid: { includeClips: 'yes' }, expectedPathFragment: '$.includeClips' },
    get_transcript: { valid: { detail: 'words', range: 'inout' }, invalid: { detail: 'invalid' }, expectedPathFragment: '$.detail' },
    list_caption_sets: { valid: { sequenceId: 'seq_1' }, invalid: { offset: -1 }, expectedPathFragment: '$.offset' },
    get_caption_set: { valid: { captionSetId: 'cs_1' }, invalid: {}, expectedPathFragment: '$.captionSetId' },
    list_markers: { valid: { range: { startSec: 0, endSec: 10 } }, invalid: { range: { startSec: -5, endSec: 10 } }, expectedPathFragment: '$.range.startSec' },
    list_commands: { valid: { query: 'razor' }, invalid: { query: 123 }, expectedPathFragment: '$.query' },
    get_job: { valid: { jobId: 'j_1' }, invalid: { jobId: '' }, expectedPathFragment: '$.jobId' },
    get_frame: { valid: { timeSec: 1.5, maxWidth: 768 }, invalid: { maxWidth: 4096 }, expectedPathFragment: '$.maxWidth' },
    transcribe: { valid: { language: 'pl', model: 'fast', wait: true }, invalid: { model: 'ultra' }, expectedPathFragment: '$.model' },
    create_captions: {
      valid: {
        language: 'pl',
        source: { kind: 'transcribe', language: 'pl', model: 'fast' },
        target: 'auto',
      },
      invalid: {
        source: { kind: 'segments', segments: [{ start: 0, end: 1 }] },
      },
      expectedPathFragment: '$.source.segments[0].text',
    },
    edit_captions: {
      valid: {
        captionSetId: 'cs_1',
        expectedRevision: 2,
        ops: [{ op: 'set_text', segmentId: 'seg_1', text: 'Cześć!' }],
      },
      invalid: {
        captionSetId: 'cs_1',
        ops: [{ op: 'set_text', segmentId: 'seg_1' }],
      },
      expectedPathFragment: '$.ops[0].text',
    },
    style_captions: { valid: { captionSetId: 'cs_1', target: 'mogrt' }, invalid: { captionSetId: 'cs_1', target: 'svg' }, expectedPathFragment: '$.target' },
    render_captions: { valid: { captionSetId: 'cs_1', trackIndex: 2 }, invalid: { captionSetId: 'cs_1', trackIndex: -1 }, expectedPathFragment: '$.trackIndex' },
    export_captions: { valid: { captionSetId: 'cs_1', format: 'srt', returnInline: true }, invalid: { captionSetId: 'cs_1', format: 'docx' }, expectedPathFragment: '$.format' },
    add_markers: {
      valid: { markers: [{ timeSec: 1.2, name: 'Fix audio', color: 'red' }] },
      invalid: { markers: [{ timeSec: 1.2, name: 'Bad', color: 'magenta' }] },
      expectedPathFragment: '$.markers[0].color',
    },
    add_notes: {
      valid: { notes: [{ text: 'Trim intro', tcSec: 2.5 }] },
      invalid: { notes: [{ text: '' }] },
      expectedPathFragment: '$.notes[0].text',
    },
    set_playhead: { valid: { timeSec: 12.34 }, invalid: { timeSec: -2 }, expectedPathFragment: '$.timeSec' },
    apply_animation: { valid: { animationId: 'move.pop', frames: 12 }, invalid: { frames: 500 }, expectedPathFragment: '$.frames' },
    run_command: { valid: { commandId: 'tx.clip.razorAll' }, invalid: {}, expectedPathFragment: '$.commandId' },
    cut_silence: { valid: { mode: 'analyze', thresholdDb: 'auto' }, invalid: { mode: 'destroy' }, expectedPathFragment: '$.mode' },
    censor: { valid: { mode: 'scan', languages: ['pl', 'en'] }, invalid: { mode: 'apply', sound: 'horn' }, expectedPathFragment: '$.sound' },
    delete_caption_set: { valid: { captionSetId: 'cs_1', removeFromTimeline: true }, invalid: { removeFromTimeline: true }, expectedPathFragment: '$.captionSetId' },
  };

  for (const toolName of EXPECTED_24_TOOLS) {
    const tc = validAndInvalidCases[toolName];
    it(`${toolName}: accepts valid input and rejects malformed input with path-specific error`, () => {
      const okRes = validateToolInput(toolName, tc.valid);
      expect(okRes.ok).toBe(true);

      const badRes = validateToolInput(toolName, tc.invalid);
      expect(badRes.ok).toBe(false);
      if (!badRes.ok) {
        const formatted = formatValidationErrors(badRes.error);
        expect(formatted).toContain(tc.expectedPathFragment);
      }
    });
  }

  it('rejects unknown tools', () => {
    const res = validateToolInput('nonexistent_tool', {});
    expect(res.ok).toBe(false);
  });
});

describe('MCP_INTEGRATION §2 & §3 dev relay stdio behavior (daemon down)', () => {
  it('answers initialize, ping, tools/list from static manifest, and returns TEXTHER_NOT_RUNNING on tools/call', async () => {
    const root = resolve(__dirname, '..', '..', '..');
    const relayScript = resolve(root, 'scripts/texther-mcp-dev.mjs');
    const missingDataDir = resolve(__dirname, '__nonexistent_data_dir__');

    const child = spawn(process.execPath, [relayScript, '--data-dir', missingDataDir], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const lines: string[] = [];
    let buf = '';
    child.stdout.on('data', (chunk: Buffer) => {
      buf += chunk.toString('utf8');
      let nl: number;
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl).trim();
        if (line) lines.push(line);
        buf = buf.slice(nl + 1);
      }
    });

    const send = (obj: unknown): void => {
      child.stdin.write(`${JSON.stringify(obj)}\n`);
    };

    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26', clientInfo: { name: 'claude-code', version: '1.0.0' } },
    });
    send({ jsonrpc: '2.0', id: 2, method: 'ping' });
    send({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
    send({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'texther_status', arguments: {} },
    });
    send({
      jsonrpc: '2.0',
      id: 5,
      method: 'prompts/get',
      params: { name: 'proofread_captions', arguments: { captionSetId: 'cs_42' } },
    });

    // Wait for all 5 responses, then close stdin to verify clean EOF exit
    const deadline = Date.now() + 5000;
    while (lines.length < 5 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25));
    }

    const exitCode = await new Promise<number | null>((resolveExit) => {
      child.once('exit', (code) => resolveExit(code));
      child.stdin.end();
    });

    expect(exitCode).toBe(0);
    expect(lines).toHaveLength(5);

    const parsed = lines.map((l) => JSON.parse(l) as { id: number; result?: Record<string, unknown> });
    const byId = new Map(parsed.map((m) => [m.id, m]));

    expect(byId.get(1)?.result?.['protocolVersion']).toBe('2025-03-26');
    expect(byId.get(2)?.result).toEqual({});

    const listedTools = byId.get(3)?.result?.['tools'] as unknown[];
    expect(listedTools).toHaveLength(24);

    const callRes = byId.get(4)?.result as {
      isError?: boolean;
      structuredContent?: { error?: { code?: string } };
    };
    expect(callRes?.isError).toBe(true);
    expect(callRes?.structuredContent?.error?.code).toBe('TEXTHER_NOT_RUNNING');

    const promptRes = byId.get(5)?.result as { messages?: { content: { text: string } }[] };
    expect(promptRes?.messages?.[0]?.content.text).toContain('cs_42');
  });
});
