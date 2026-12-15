// spec: FEATURES §7.6, PLAN Phase 8 (.txmacro validation, cycle/depth, round-trip, runner)
import { describe, expect, it } from 'vitest';
import { runMacro, type MacroStepStatus } from '../../../src/core/macros/run';
import {
  exportMacroJson,
  resolveMacroImportCollision,
  slugifyMacroFilename,
  type TxMacro,
} from '../../../src/core/macros/schema';
import { validateMacro, validateMacroWithWarnings } from '../../../src/core/macros/validate';

function makeMacro(overrides: Partial<TxMacro> = {}): TxMacro {
  return {
    format: 'texther.macro',
    version: 1,
    id: 'm-root',
    name: 'Polish Rough Cut',
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
    appVersion: '0.1.0',
    hotkey: 'Ctrl+Shift+R',
    steps: [
      { id: 's1', enabled: true, onError: 'stop', type: 'command', commandId: 'tx.clip.razorAll' },
      { id: 's2', enabled: true, onError: 'continue', type: 'delay', ms: 50 },
    ],
    ...overrides,
  };
}

describe('FEATURES §7.6 — .txmacro schema & validator', () => {
  it('preserves unknown top-level and step fields and round-trips byte-identically', () => {
    const raw = {
      ...makeMacro(),
      futureFlag: true,
      customAuthorMeta: { team: 'post' },
      steps: [
        {
          id: 's1',
          enabled: true,
          onError: 'stop',
          type: 'command',
          commandId: 'tx.clip.razorAll',
          futureStepHint: 42,
        },
      ],
    };

    const validated = validateMacro(raw, {
      knownCommands: new Set(['tx.clip.razorAll']),
      macros: new Map(),
    });
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    expect(validated.value['futureFlag']).toBe(true);
    expect(validated.value.steps[0]?.['futureStepHint']).toBe(42);

    const exportedWithHotkey = exportMacroJson(validated.value, { includeHotkey: true });
    const reParsed = validateMacro(JSON.parse(exportedWithHotkey), {
      knownCommands: new Set(['tx.clip.razorAll']),
      macros: new Map(),
    });
    expect(reParsed.ok).toBe(true);
    if (!reParsed.ok) return;
    expect(exportMacroJson(reParsed.value, { includeHotkey: true })).toBe(exportedWithHotkey);

    // Default export strips hotkey
    const withoutHotkey = JSON.parse(exportMacroJson(validated.value));
    expect(withoutHotkey.hotkey).toBeUndefined();
    expect(slugifyMacroFilename('Żółty Montaż 2026!')).toBe('zolty-montaz-2026.txmacro');
  });

  it('keeps unknown commandIds as warnings rather than rejecting', () => {
    const m = makeMacro({
      steps: [{ id: 's1', enabled: true, onError: 'stop', type: 'command', commandId: 'tx.unknown.plugin' }],
    });
    const res = validateMacroWithWarnings(m, {
      knownCommands: new Set(['tx.clip.razorAll']),
      macros: new Map(),
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.warnings.some((w) => w.code === 'UNKNOWN_COMMAND')).toBe(true);
    }
  });

  it('rejects direct and indirect macro cycles and enforces nesting depth <= 4', () => {
    const selfCycle = makeMacro({
      id: 'mA',
      steps: [{ id: 's1', enabled: true, onError: 'stop', type: 'macro', macroId: 'mA' }],
    });
    const rSelf = validateMacro(selfCycle, { knownCommands: new Set(), macros: new Map() });
    expect(rSelf.ok).toBe(false);
    if (!rSelf.ok) expect(rSelf.error.some((i) => i.code === 'CYCLE_DETECTED')).toBe(true);

    const mB = makeMacro({
      id: 'mB',
      steps: [{ id: 's1', enabled: true, onError: 'stop', type: 'macro', macroId: 'mA' }],
    });
    const mA = makeMacro({
      id: 'mA',
      steps: [{ id: 's1', enabled: true, onError: 'stop', type: 'macro', macroId: 'mB' }],
    });
    const rMutual = validateMacro(mA, { knownCommands: new Set(), macros: new Map([['mB', mB]]) });
    expect(rMutual.ok).toBe(false);
    if (!rMutual.ok) expect(rMutual.error.some((i) => i.code === 'CYCLE_DETECTED')).toBe(true);

    // Chain depth 4 (m1 -> m2 -> m3 -> m4) OK; depth 5 (m1 -> ... -> m5) rejected
    const m5 = makeMacro({ id: 'm5', steps: [{ id: 's', enabled: true, onError: 'stop', type: 'delay', ms: 0 }] });
    const m4 = makeMacro({ id: 'm4', steps: [{ id: 's', enabled: true, onError: 'stop', type: 'macro', macroId: 'm5' }] });
    const m3 = makeMacro({ id: 'm3', steps: [{ id: 's', enabled: true, onError: 'stop', type: 'macro', macroId: 'm4' }] });
    const m2 = makeMacro({ id: 'm2', steps: [{ id: 's', enabled: true, onError: 'stop', type: 'macro', macroId: 'm3' }] });
    const m1 = makeMacro({ id: 'm1', steps: [{ id: 's', enabled: true, onError: 'stop', type: 'macro', macroId: 'm2' }] });

    const map4 = new Map([
      ['m2', m2],
      ['m3', m3],
      ['m4', makeMacro({ id: 'm4', steps: [{ id: 's', enabled: true, onError: 'stop', type: 'delay', ms: 0 }] })],
    ]);
    expect(validateMacro(m1, { knownCommands: new Set(), macros: map4 }).ok).toBe(true);

    const map5 = new Map([
      ['m2', m2],
      ['m3', m3],
      ['m4', m4],
      ['m5', m5],
    ]);
    const r5 = validateMacro(m1, { knownCommands: new Set(), macros: map5 });
    expect(r5.ok).toBe(false);
    if (!r5.ok) expect(r5.error.some((i) => i.code === 'MAX_DEPTH_EXCEEDED')).toBe(true);
  });

  it('handles import collisions (replace, keep-both, cancel)', () => {
    const incoming = makeMacro({ id: 'm1', name: 'Cut' });
    const existing = new Set(['m1']);
    expect(resolveMacroImportCollision(incoming, existing, 'cancel', () => 'm2')).toBeNull();
    expect(resolveMacroImportCollision(incoming, existing, 'replace', () => 'm2')?.id).toBe('m1');
    const kept = resolveMacroImportCollision(incoming, existing, 'keep-both', () => 'm2');
    expect(kept?.id).toBe('m2');
    expect(kept?.name).toBe('Cut (Copy)');
  });
});

describe('FEATURES §7.6 — runMacro execution', () => {
  it('honours onError stop vs continue, disabled steps, and AbortSignal', async () => {
    const macro = makeMacro({
      steps: [
        { id: 's0', enabled: false, onError: 'stop', type: 'command', commandId: 'a' },
        { id: 's1', enabled: true, onError: 'continue', type: 'command', commandId: 'fail' },
        { id: 's2', enabled: true, onError: 'stop', type: 'command', commandId: 'ok' },
      ],
    });

    const events: [number, MacroStepStatus][] = [];
    const ac = new AbortController();
    const report = await runMacro(
      macro,
      { source: 'macro', nowMs: 1000 },
      {
        signal: ac.signal,
        onStep: (i, st) => events.push([i, st]),
        executeStep: async (step) => {
          if (step.type === 'command' && step.commandId === 'fail') {
            return { ok: false, error: 'boom' };
          }
          return { ok: true };
        },
      },
    );

    expect(report.skippedSteps).toBe(1);
    expect(report.failedSteps).toBe(1);
    expect(report.completedSteps).toBe(1);
    expect(report.ok).toBe(false);
    expect(events).toEqual([
      [0, 'skipped'],
      [1, 'running'],
      [1, 'error'],
      [2, 'running'],
      [2, 'ok'],
    ]);

    // Stop on error halts immediately
    const stopMacro = makeMacro({
      steps: [
        { id: 's1', enabled: true, onError: 'stop', type: 'command', commandId: 'fail' },
        { id: 's2', enabled: true, onError: 'stop', type: 'command', commandId: 'ok' },
      ],
    });
    const stopReport = await runMacro(
      stopMacro,
      { source: 'macro', nowMs: 1000 },
      {
        signal: new AbortController().signal,
        onStep: () => undefined,
        executeStep: async () => ({ ok: false, error: 'halt' }),
      },
    );
    expect(stopReport.steps).toHaveLength(1);
    expect(stopReport.completedSteps).toBe(0);

    // AbortSignal cancels mid-run
    const ac2 = new AbortController();
    const abortReport = await runMacro(
      makeMacro({
        steps: [
          { id: 's1', enabled: true, onError: 'stop', type: 'command', commandId: 'first' },
          { id: 's2', enabled: true, onError: 'stop', type: 'command', commandId: 'second' },
        ],
      }),
      { source: 'macro', nowMs: 1000 },
      {
        signal: ac2.signal,
        onStep: () => undefined,
        executeStep: async () => {
          ac2.abort();
          return { ok: true };
        },
      },
    );
    expect(abortReport.cancelled).toBe(true);
    expect(abortReport.completedSteps).toBe(1);
  });
});
