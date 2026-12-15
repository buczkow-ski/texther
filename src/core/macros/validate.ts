// spec: FEATURES §7.6 (.txmacro validation, cycle & depth checks, unknown-field preservation)
import { parseAccelerator } from '../input/accelerator';
import { ALL_TOOL_IDS } from '../model/ids';
import { err, ok, type Result } from '../util/result';
import {
  KNOWN_MACRO_STEP_TYPES,
  MAX_MACRO_DEPTH,
  TX_MACRO_FORMAT,
  TX_MACRO_VERSION,
  type MacroStep,
  type TxMacro,
} from './schema';

export interface MacroIssue {
  severity: 'error' | 'warning';
  code:
    | 'INVALID_FORMAT'
    | 'MISSING_FIELD'
    | 'INVALID_FIELD'
    | 'INVALID_STEP'
    | 'UNKNOWN_COMMAND'
    | 'UNKNOWN_MACRO'
    | 'CYCLE_DETECTED'
    | 'MAX_DEPTH_EXCEEDED'
    | 'INVALID_ACCELERATOR'
    | 'DELAY_OUT_OF_RANGE';
  path: string;
  message: string;
}

export interface MacroValidationContext {
  knownCommands: ReadonlySet<string>;
  macros: ReadonlyMap<string, TxMacro>;
  maxDepth?: number;
}

export interface ValidatedMacro {
  macro: TxMacro;
  warnings: MacroIssue[];
}

const VALID_TOOL_IDS = new Set<string>(ALL_TOOL_IDS);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function validateStep(
  raw: unknown,
  idx: number,
  ctx: MacroValidationContext,
  issues: MacroIssue[],
): MacroStep | null {
  const path = `steps[${idx}]`;
  if (!isRecord(raw)) {
    issues.push({ severity: 'error', code: 'INVALID_STEP', path, message: 'Step must be an object' });
    return null;
  }

  const id = raw['id'];
  const enabled = raw['enabled'];
  const onError = raw['onError'];
  const type = raw['type'];

  if (typeof id !== 'string' || !id.trim()) {
    issues.push({ severity: 'error', code: 'MISSING_FIELD', path: `${path}.id`, message: 'Step id must be a non-empty string' });
  }
  if (typeof enabled !== 'boolean') {
    issues.push({ severity: 'error', code: 'INVALID_FIELD', path: `${path}.enabled`, message: 'Step enabled must be boolean' });
  }
  if (onError !== 'stop' && onError !== 'continue') {
    issues.push({
      severity: 'error',
      code: 'INVALID_FIELD',
      path: `${path}.onError`,
      message: 'Step onError must be "stop" or "continue"',
    });
  }
  if (typeof type !== 'string' || !KNOWN_MACRO_STEP_TYPES.has(type)) {
    issues.push({
      severity: 'error',
      code: 'INVALID_STEP',
      path: `${path}.type`,
      message: `Unknown step type: ${String(type)}`,
    });
    return null;
  }

  switch (type) {
    case 'command': {
      const commandId = raw['commandId'];
      if (typeof commandId !== 'string' || !commandId.trim()) {
        issues.push({ severity: 'error', code: 'MISSING_FIELD', path: `${path}.commandId`, message: 'commandId required' });
      } else if (ctx.knownCommands.size > 0 && !ctx.knownCommands.has(commandId)) {
        issues.push({
          severity: 'warning',
          code: 'UNKNOWN_COMMAND',
          path: `${path}.commandId`,
          message: `Command "${commandId}" is missing on this machine`,
        });
      }
      break;
    }
    case 'effect': {
      const ef = raw['effect'];
      if (!isRecord(ef) || (ef['kind'] !== 'video' && ef['kind'] !== 'audio') || typeof ef['name'] !== 'string') {
        issues.push({ severity: 'error', code: 'INVALID_FIELD', path: `${path}.effect`, message: 'Invalid effect config' });
      }
      if (raw['target'] !== 'selection' && raw['target'] !== 'playhead-clip') {
        issues.push({ severity: 'error', code: 'INVALID_FIELD', path: `${path}.target`, message: 'Invalid effect target' });
      }
      break;
    }
    case 'transition': {
      const tr = raw['transition'];
      if (!isRecord(tr) || (tr['kind'] !== 'video' && tr['kind'] !== 'audio') || typeof tr['name'] !== 'string') {
        issues.push({ severity: 'error', code: 'INVALID_FIELD', path: `${path}.transition`, message: 'Invalid transition config' });
      }
      if (raw['at'] !== 'start' && raw['at'] !== 'end' && raw['at'] !== 'both') {
        issues.push({ severity: 'error', code: 'INVALID_FIELD', path: `${path}.at`, message: 'Transition at must be start|end|both' });
      }
      break;
    }
    case 'preset': {
      if (typeof raw['presetName'] !== 'string' || !raw['presetName'].trim()) {
        issues.push({ severity: 'error', code: 'MISSING_FIELD', path: `${path}.presetName`, message: 'presetName required' });
      }
      break;
    }
    case 'animation': {
      if (typeof raw['animationId'] !== 'string' || !raw['animationId'].trim()) {
        issues.push({ severity: 'error', code: 'MISSING_FIELD', path: `${path}.animationId`, message: 'animationId required' });
      }
      if (raw['direction'] !== 'in' && raw['direction'] !== 'out' && raw['direction'] !== 'both') {
        issues.push({ severity: 'error', code: 'INVALID_FIELD', path: `${path}.direction`, message: 'Invalid direction' });
      }
      if (typeof raw['frames'] !== 'number' || !Number.isFinite(raw['frames']) || raw['frames'] < 1) {
        issues.push({ severity: 'error', code: 'INVALID_FIELD', path: `${path}.frames`, message: 'frames must be >= 1' });
      }
      break;
    }
    case 'profile': {
      if (typeof raw['profileId'] !== 'string' || !raw['profileId'].trim()) {
        issues.push({ severity: 'error', code: 'MISSING_FIELD', path: `${path}.profileId`, message: 'profileId required' });
      }
      break;
    }
    case 'library': {
      if (typeof raw['itemId'] !== 'string' || !raw['itemId'].trim()) {
        issues.push({ severity: 'error', code: 'MISSING_FIELD', path: `${path}.itemId`, message: 'itemId required' });
      }
      if (raw['at'] !== 'playhead') {
        issues.push({ severity: 'error', code: 'INVALID_FIELD', path: `${path}.at`, message: 'library.at must be "playhead"' });
      }
      break;
    }
    case 'param': {
      if (typeof raw['component'] !== 'string' || typeof raw['param'] !== 'string' || raw['value'] === undefined) {
        issues.push({ severity: 'error', code: 'INVALID_FIELD', path, message: 'param step requires component, param, value' });
      }
      if (raw['target'] !== 'selection') {
        issues.push({ severity: 'error', code: 'INVALID_FIELD', path: `${path}.target`, message: 'param.target must be "selection"' });
      }
      break;
    }
    case 'playhead': {
      const modes = new Set(['absolute', 'relative', 'nextEdit', 'prevEdit', 'in', 'out']);
      if (typeof raw['mode'] !== 'string' || !modes.has(raw['mode'])) {
        issues.push({ severity: 'error', code: 'INVALID_FIELD', path: `${path}.mode`, message: 'Invalid playhead mode' });
      }
      break;
    }
    case 'keystroke': {
      const acc = raw['accelerator'];
      if (typeof acc !== 'string') {
        issues.push({ severity: 'error', code: 'INVALID_ACCELERATOR', path: `${path}.accelerator`, message: 'accelerator must be string' });
      } else {
        const parsed = parseAccelerator(acc);
        if (!parsed.ok) {
          issues.push({ severity: 'error', code: 'INVALID_ACCELERATOR', path: `${path}.accelerator`, message: parsed.error });
        }
      }
      break;
    }
    case 'delay': {
      const ms = raw['ms'];
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0 || ms > 10000) {
        issues.push({
          severity: 'error',
          code: 'DELAY_OUT_OF_RANGE',
          path: `${path}.ms`,
          message: 'Delay ms must be between 0 and 10000',
        });
      }
      break;
    }
    case 'macro': {
      const macroId = raw['macroId'];
      if (typeof macroId !== 'string' || !macroId.trim()) {
        issues.push({ severity: 'error', code: 'MISSING_FIELD', path: `${path}.macroId`, message: 'macroId required' });
      }
      break;
    }
    case 'tool': {
      const toolId = raw['toolId'];
      if (typeof toolId !== 'string' || !VALID_TOOL_IDS.has(toolId)) {
        issues.push({ severity: 'error', code: 'INVALID_FIELD', path: `${path}.toolId`, message: `Unknown toolId: ${String(toolId)}` });
      }
      if (typeof raw['action'] !== 'string' || !raw['action'].trim()) {
        issues.push({ severity: 'error', code: 'MISSING_FIELD', path: `${path}.action`, message: 'tool action required' });
      }
      break;
    }
  }

  // Shallow clone preserving all unknown fields on the step
  return { ...raw } as MacroStep;
}

function checkCyclesAndDepth(
  root: TxMacro,
  macros: ReadonlyMap<string, TxMacro>,
  maxDepth: number,
  issues: MacroIssue[],
): void {
  const all = new Map<string, TxMacro>(macros);
  all.set(root.id, root);

  function dfs(current: TxMacro, chain: readonly string[], depth: number): void {
    for (let i = 0; i < current.steps.length; i++) {
      const step = current.steps[i]!;
      if (step.type !== 'macro') continue;
      const targetId = step.macroId;
      if (chain.includes(targetId)) {
        issues.push({
          severity: 'error',
          code: 'CYCLE_DETECTED',
          path: `steps[${i}].macroId`,
          message: `Macro cycle detected: ${[...chain, targetId].join(' -> ')}`,
        });
        continue;
      }
      const nextDepth = depth + 1;
      if (nextDepth > maxDepth) {
        issues.push({
          severity: 'error',
          code: 'MAX_DEPTH_EXCEEDED',
          path: `steps[${i}].macroId`,
          message: `Nested macro depth ${nextDepth} exceeds limit of ${maxDepth}`,
        });
        continue;
      }
      const target = all.get(targetId);
      if (!target) {
        issues.push({
          severity: 'warning',
          code: 'UNKNOWN_MACRO',
          path: `steps[${i}].macroId`,
          message: `Referenced macro "${targetId}" is missing`,
        });
        continue;
      }
      dfs(target, [...chain, targetId], nextDepth);
    }
  }

  dfs(root, [root.id], 1);
}

/**
 * Validates a `.txmacro` payload.
 * Preserves unknown top-level and step fields; rejects cycles and nesting depth > 4;
 * keeps unknown commands/macros as warnings rather than errors.
 */
export function validateMacro(
  input: unknown,
  ctx: MacroValidationContext,
): Result<TxMacro, MacroIssue[]> {
  const res = validateMacroWithWarnings(input, ctx);
  return res.ok ? ok(res.value.macro) : res;
}

export function validateMacroWithWarnings(
  input: unknown,
  ctx: MacroValidationContext,
): Result<ValidatedMacro, MacroIssue[]> {
  const issues: MacroIssue[] = [];
  if (!isRecord(input)) {
    return err([
      { severity: 'error', code: 'INVALID_FORMAT', path: '$', message: 'Macro must be a JSON object' },
    ]);
  }

  if (input['format'] !== TX_MACRO_FORMAT) {
    issues.push({
      severity: 'error',
      code: 'INVALID_FORMAT',
      path: 'format',
      message: `Expected format "${TX_MACRO_FORMAT}", got "${String(input['format'])}"`,
    });
  }
  if (input['version'] !== TX_MACRO_VERSION) {
    issues.push({
      severity: 'error',
      code: 'INVALID_FORMAT',
      path: 'version',
      message: `Expected version ${TX_MACRO_VERSION}, got "${String(input['version'])}"`,
    });
  }

  for (const field of ['id', 'name', 'createdAt', 'updatedAt', 'appVersion'] as const) {
    const val = input[field];
    if (typeof val !== 'string' || !val.trim()) {
      issues.push({
        severity: 'error',
        code: 'MISSING_FIELD',
        path: field,
        message: `${field} must be a non-empty string`,
      });
    }
  }

  if (input['hotkey'] !== undefined) {
    if (typeof input['hotkey'] !== 'string') {
      issues.push({
        severity: 'error',
        code: 'INVALID_ACCELERATOR',
        path: 'hotkey',
        message: 'hotkey must be a string',
      });
    } else if (input['hotkey'].trim().length > 0) {
      const parsed = parseAccelerator(input['hotkey']);
      if (!parsed.ok) {
        issues.push({
          severity: 'error',
          code: 'INVALID_ACCELERATOR',
          path: 'hotkey',
          message: parsed.error,
        });
      }
    }
  }

  const steps: MacroStep[] = [];
  if (!Array.isArray(input['steps'])) {
    issues.push({
      severity: 'error',
      code: 'MISSING_FIELD',
      path: 'steps',
      message: 'steps must be an array',
    });
  } else {
    for (let i = 0; i < input['steps'].length; i++) {
      const st = validateStep(input['steps'][i], i, ctx, issues);
      if (st) steps.push(st);
    }
  }

  // Preserve all unknown top-level fields by cloning input
  const macro: TxMacro = {
    ...input,
    format: TX_MACRO_FORMAT,
    version: TX_MACRO_VERSION,
    id: typeof input['id'] === 'string' ? input['id'] : '',
    name: typeof input['name'] === 'string' ? input['name'] : '',
    createdAt: typeof input['createdAt'] === 'string' ? input['createdAt'] : '',
    updatedAt: typeof input['updatedAt'] === 'string' ? input['updatedAt'] : '',
    appVersion: typeof input['appVersion'] === 'string' ? input['appVersion'] : '',
    steps,
  };

  if (macro.id && steps.length > 0) {
    checkCyclesAndDepth(macro, ctx.macros, ctx.maxDepth ?? MAX_MACRO_DEPTH, issues);
  }

  const errors = issues.filter((i) => i.severity === 'error');
  if (errors.length > 0) {
    return err(issues);
  }

  return ok({ macro, warnings: issues });
}
