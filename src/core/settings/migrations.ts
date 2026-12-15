// spec: ARCHITECTURE §6, §7.1, PLAN Phase 1
import { deepClone } from '../util/deep-equal';
import { createDefaultSettings } from './defaults';
import { type AppSettings } from './schema';

export interface MigrationResult<T> {
  data: T;
  migratedFrom?: number;
  warnings: string[];
}

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

/**
 * Migrates raw settings JSON from older versions (v0 -> v1) safely without throwing.
 */
export function migrateSettings(raw: unknown): MigrationResult<AppSettings> {
  const warnings: string[] = [];
  if (!isRecord(raw)) {
    return { data: createDefaultSettings(), warnings: ['Settings payload was not an object; reset to defaults'] };
  }

  const version = typeof raw['version'] === 'number' ? raw['version'] : 0;
  if (version === 0) {
    const next = createDefaultSettings();
    // v0 flat legacy keys -> v1 structured schema
    if (raw['language'] === 'auto' || raw['language'] === 'en' || raw['language'] === 'pl') {
      next.ui.language = raw['language'];
    }
    if (raw['busyIndicator'] === 'off' || raw['busyIndicator'] === 'banner' || raw['busyIndicator'] === 'glow') {
      next.ui.busyIndicator = raw['busyIndicator'];
    }
    if (typeof raw['streamerMode'] === 'boolean') {
      next.privacy.streamerMode = raw['streamerMode'];
    }
    if (raw['whisperModel'] === 'fast' || raw['whisperModel'] === 'precise') {
      next.transcription.model = raw['whisperModel'];
    }
    if (typeof raw['searchbarHotkey'] === 'string' && raw['searchbarHotkey'].trim()) {
      next.hotkeys.searchbar = raw['searchbarHotkey'].trim();
    }
    return { data: next, migratedFrom: 0, warnings };
  }

  if (version > 1) {
    warnings.push(`Unknown future settings version ${version}; preserving compatible fields`);
  }

  // Merge shallow sections onto v1 defaults
  const base = createDefaultSettings();
  const mergeSection = <K extends keyof AppSettings>(key: K): void => {
    const incoming = raw[key];
    const target = base[key];
    if (isRecord(incoming) && isRecord(target)) {
      Object.assign(target, deepClone(incoming));
    }
  };

  mergeSection('ui');
  mergeSection('mcp');
  mergeSection('helper');
  mergeSection('hotkeys');
  mergeSection('deeplinks');
  mergeSection('transcription');
  mergeSection('paths');
  mergeSection('privacy');
  mergeSection('debug');
  if (isRecord(raw['tools'])) {
    base.tools = deepClone(raw['tools']) as AppSettings['tools'];
  }
  base.version = 1;

  return { data: base, warnings };
}
