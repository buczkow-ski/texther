// spec: ARCHITECTURE §4.6 (Accelerator grammar), PLAN Phase 1
import { err, ok, type Result } from '../util/result';

export type CanonicalModifier = 'Ctrl' | 'Alt' | 'Shift' | 'Cmd';

export interface ParsedAccelerator {
  modifiers: readonly CanonicalModifier[];
  key: string;
  canonical: string;
}

const MODIFIER_ORDER: readonly CanonicalModifier[] = ['Ctrl', 'Alt', 'Shift', 'Cmd'];

const MODIFIER_ALIASES: Readonly<Record<string, CanonicalModifier>> = {
  ctrl: 'Ctrl',
  control: 'Ctrl',
  alt: 'Alt',
  opt: 'Alt',
  option: 'Alt',
  shift: 'Shift',
  cmd: 'Cmd',
  command: 'Cmd',
  meta: 'Cmd',
  win: 'Cmd',
  super: 'Cmd',
};

const NAMED_KEYS = new Set<string>([
  'Space',
  'Enter',
  'Tab',
  'Esc',
  'Backspace',
  'Delete',
  'Up',
  'Down',
  'Left',
  'Right',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Comma',
  'Period',
  'Slash',
  'Semicolon',
  'Quote',
  'BracketLeft',
  'BracketRight',
  'Backslash',
  'Minus',
  'Equal',
  'Backquote',
]);

const NAMED_KEY_CASE_MAP = new Map<string, string>(
  [...NAMED_KEYS].map((k) => [k.toLowerCase(), k]),
);

function parseKeyToken(raw: string): string | null {
  if (/^[A-Za-z]$/.test(raw)) return raw.toUpperCase();
  if (/^[0-9]$/.test(raw)) return raw;
  const fMatch = raw.match(/^[Ff](\d{1,2})$/);
  if (fMatch) {
    const n = Number(fMatch[1]);
    if (n >= 1 && n <= 24) return `F${n}`;
    return null;
  }
  const numMatch = raw.match(/^[Nn]um([0-9])$/);
  if (numMatch) return `Num${numMatch[1]}`;
  return NAMED_KEY_CASE_MAP.get(raw.toLowerCase()) ?? null;
}

export function parseAccelerator(input: string): Result<ParsedAccelerator, string> {
  if (typeof input !== 'string') return err('Accelerator must be a string');
  const trimmed = input.trim();
  if (!trimmed) return err('Accelerator is empty');
  if (trimmed.startsWith('+') || trimmed.endsWith('+') || trimmed.includes('++')) {
    return err(`Malformed accelerator: "${input}"`);
  }

  const tokens = trimmed.split('+').map((t) => t.trim());
  if (tokens.some((t) => t.length === 0)) {
    return err(`Empty token in accelerator: "${input}"`);
  }

  const keyToken = tokens[tokens.length - 1] as string;
  const modTokens = tokens.slice(0, -1);

  const modSet = new Set<CanonicalModifier>();
  for (const m of modTokens) {
    const canon = MODIFIER_ALIASES[m.toLowerCase()];
    if (!canon) {
      return err(`Unknown modifier "${m}" in accelerator "${input}"`);
    }
    if (modSet.has(canon)) {
      return err(`Duplicate modifier "${canon}" in accelerator "${input}"`);
    }
    modSet.add(canon);
  }

  // Reject modifier-only accelerators
  if (MODIFIER_ALIASES[keyToken.toLowerCase()]) {
    return err(`Accelerator "${input}" is missing a non-modifier key`);
  }

  const key = parseKeyToken(keyToken);
  if (!key) {
    return err(`Invalid key "${keyToken}" in accelerator "${input}"`);
  }

  const modifiers = MODIFIER_ORDER.filter((m) => modSet.has(m));
  const canonical = modifiers.length > 0 ? `${modifiers.join('+')}+${key}` : key;
  return ok({ modifiers, key, canonical });
}

export function formatAcceleratorForPlatform(acc: ParsedAccelerator, platform: 'win' | 'mac'): string {
  if (platform === 'mac') {
    const glyphs: Record<CanonicalModifier, string> = {
      Ctrl: '⌃',
      Alt: '⌥',
      Shift: '⇧',
      Cmd: '⌘',
    };
    return `${acc.modifiers.map((m) => glyphs[m]).join('')}${acc.key}`;
  }
  const labels: Record<CanonicalModifier, string> = {
    Ctrl: 'Ctrl',
    Alt: 'Alt',
    Shift: 'Shift',
    Cmd: 'Win',
  };
  return acc.modifiers.length > 0 ? `${acc.modifiers.map((m) => labels[m]).join('+')}+${acc.key}` : acc.key;
}
