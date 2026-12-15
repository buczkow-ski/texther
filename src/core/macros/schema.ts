// spec: FEATURES §7.6 (.txmacro v1 schema)
import type { ToolId } from '../model/ids';

export const TX_MACRO_FORMAT = 'texther.macro' as const;
export const TX_MACRO_VERSION = 1 as const;
export const TX_MACRO_MIME = 'application/vnd.texther.macro+json' as const;
export const MAX_MACRO_DEPTH = 4;

export type MacroParamValue = number | boolean | string | number[];

export type MacroCurveRef =
  | { kind: 'preset'; id: string }
  | { kind: 'bezier'; points: [number, number, number, number] };

export interface MacroStepBase {
  id: string;
  enabled: boolean;
  onError: 'stop' | 'continue';
  note?: string;
  [extraKey: string]: unknown;
}

export type MacroStepPayload =
  | { type: 'command'; commandId: string; args?: Record<string, unknown> }
  | {
      type: 'effect';
      effect: { kind: 'video' | 'audio'; matchName?: string; name: string };
      target: 'selection' | 'playhead-clip';
    }
  | {
      type: 'transition';
      transition: { kind: 'video' | 'audio'; matchName?: string; name: string };
      at: 'start' | 'end' | 'both';
      durationFrames?: number;
    }
  | { type: 'preset'; presetName: string; presetFile?: string }
  | {
      type: 'animation';
      animationId: string;
      direction: 'in' | 'out' | 'both';
      frames: number;
      ease?: MacroCurveRef;
      intensity?: number;
    }
  | { type: 'profile'; profileId: string }
  | { type: 'library'; itemId: string; at: 'playhead' }
  | {
      type: 'param';
      component: string;
      param: string;
      value: MacroParamValue;
      target: 'selection';
    }
  | {
      type: 'playhead';
      mode: 'absolute' | 'relative' | 'nextEdit' | 'prevEdit' | 'in' | 'out';
      frames?: number;
    }
  | { type: 'keystroke'; accelerator: string }
  | { type: 'delay'; ms: number }
  | { type: 'macro'; macroId: string }
  | { type: 'tool'; toolId: ToolId; action: string; args?: Record<string, unknown> };

export type MacroStep = MacroStepBase & MacroStepPayload;

export interface TxMacro {
  format: typeof TX_MACRO_FORMAT;
  version: typeof TX_MACRO_VERSION;
  id: string;
  name: string;
  description?: string;
  icon?: string;
  color?: string;
  createdAt: string;
  updatedAt: string;
  appVersion: string;
  hotkey?: string;
  steps: MacroStep[];
  /** Preserved unknown top-level fields from newer versions or third-party tools. */
  [extraKey: string]: unknown;
}

export const KNOWN_MACRO_STEP_TYPES = new Set<string>([
  'command',
  'effect',
  'transition',
  'preset',
  'animation',
  'profile',
  'library',
  'param',
  'playhead',
  'keystroke',
  'delay',
  'macro',
  'tool',
]);

export function slugifyMacroFilename(name: string): string {
  const slug = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[łŁ]/g, 'l')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${slug || 'macro'}.txmacro`;
}

export interface ExportMacroOptions {
  includeHotkey?: boolean;
}

export function exportMacroJson(macro: TxMacro, opts: ExportMacroOptions = {}): string {
  const copy: Record<string, unknown> = { ...macro };
  if (!opts.includeHotkey) {
    delete copy['hotkey'];
  }
  return JSON.stringify(copy, null, 2) + '\n';
}

export type MacroImportCollisionStrategy = 'replace' | 'keep-both' | 'cancel';

export function resolveMacroImportCollision(
  incoming: TxMacro,
  existingIds: ReadonlySet<string>,
  strategy: MacroImportCollisionStrategy,
  makeNewId: () => string,
  nowIso?: string,
): TxMacro | null {
  if (!existingIds.has(incoming.id)) {
    return { ...incoming };
  }
  if (strategy === 'cancel') return null;
  if (strategy === 'replace') return { ...incoming };
  return {
    ...incoming,
    id: makeNewId(),
    name: `${incoming.name} (Copy)`,
    ...(nowIso ? { updatedAt: nowIso } : {}),
  };
}
