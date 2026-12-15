// spec: ARCHITECTURE §7.1, PLAN Phase 1
import { err, ok, type Result } from '../util/result';
import { createDefaultSettings } from './defaults';
import { migrateSettings } from './migrations';
import { type AppSettings } from './schema';

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function oneOf<T extends string>(val: unknown, allowed: readonly T[], fallback: T): T {
  return typeof val === 'string' && (allowed as readonly string[]).includes(val) ? (val as T) : fallback;
}

function bool(val: unknown, fallback: boolean): boolean {
  return typeof val === 'boolean' ? val : fallback;
}

function num(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.min(max, Math.max(min, val));
}

export function validateSettings(raw: unknown): Result<AppSettings, string> {
  if (!isRecord(raw)) {
    return err('Settings must be a JSON object');
  }
  const migrated = migrateSettings(raw).data;
  const def = createDefaultSettings();

  const out: AppSettings = {
    version: 1,
    ui: {
      language: oneOf(migrated.ui.language, ['auto', 'en', 'pl'] as const, def.ui.language),
      busyIndicator: oneOf(migrated.ui.busyIndicator, ['off', 'banner', 'glow'] as const, def.ui.busyIndicator),
      density: oneOf(migrated.ui.density, ['compact', 'comfortable'] as const, def.ui.density),
      reduceMotion: bool(migrated.ui.reduceMotion, def.ui.reduceMotion),
      hoverPreviews: bool(migrated.ui.hoverPreviews, def.ui.hoverPreviews),
      confirmDestructive: bool(migrated.ui.confirmDestructive, def.ui.confirmDestructive),
      toastDurationMs: num(migrated.ui.toastDurationMs, 1000, 30000, def.ui.toastDurationMs),
    },
    mcp: {
      enabled: bool(migrated.mcp.enabled, def.mcp.enabled),
      permission: oneOf(migrated.mcp.permission, ['read', 'edit', 'full'] as const, def.mcp.permission),
      confirmDestructive: bool(migrated.mcp.confirmDestructive, def.mcp.confirmDestructive),
      allowFrames: bool(migrated.mcp.allowFrames, def.mcp.allowFrames),
    },
    helper: {
      autoStart: bool(migrated.helper.autoStart, def.helper.autoStart),
      ...(typeof migrated.helper.customPath === 'string' && migrated.helper.customPath.trim()
        ? { customPath: migrated.helper.customPath.trim() }
        : {}),
      resident: bool(migrated.helper.resident, def.helper.resident),
      device: oneOf(migrated.helper.device, ['auto', 'cpu', 'gpu'] as const, def.helper.device),
      ...(typeof migrated.helper.threads === 'number' && Number.isFinite(migrated.helper.threads)
        ? { threads: Math.max(1, Math.min(128, Math.round(migrated.helper.threads))) }
        : {}),
    },
    hotkeys: {
      searchbar:
        typeof migrated.hotkeys.searchbar === 'string' && migrated.hotkeys.searchbar.trim()
          ? migrated.hotkeys.searchbar.trim()
          : def.hotkeys.searchbar,
      pasteImageMac:
        typeof migrated.hotkeys.pasteImageMac === 'string' && migrated.hotkeys.pasteImageMac.trim()
          ? migrated.hotkeys.pasteImageMac.trim()
          : def.hotkeys.pasteImageMac,
      smartPasteWin: bool(migrated.hotkeys.smartPasteWin, def.hotkeys.smartPasteWin),
      bindings: Array.isArray(migrated.hotkeys.bindings)
        ? migrated.hotkeys.bindings.filter(
            (b) =>
              isRecord(b) &&
              typeof b['id'] === 'string' &&
              typeof b['accelerator'] === 'string' &&
              (b['scope'] === 'adobe-foreground' ||
                b['scope'] === 'premiere-foreground' ||
                b['scope'] === 'global'),
          )
        : [],
    },
    deeplinks: {
      enabled: bool(migrated.deeplinks.enabled, def.deeplinks.enabled),
      allowUnattended: bool(migrated.deeplinks.allowUnattended, def.deeplinks.allowUnattended),
    },
    transcription: {
      model: oneOf(migrated.transcription.model, ['fast', 'precise'] as const, def.transcription.model),
      language:
        typeof migrated.transcription.language === 'string' && migrated.transcription.language.trim()
          ? migrated.transcription.language.trim()
          : def.transcription.language,
      vad: bool(migrated.transcription.vad, def.transcription.vad),
    },
    paths: {
      mediaFolderMode: oneOf(migrated.paths.mediaFolderMode, ['project', 'cache'] as const, def.paths.mediaFolderMode),
      ...(typeof migrated.paths.sfxFolder === 'string' && migrated.paths.sfxFolder.trim()
        ? { sfxFolder: migrated.paths.sfxFolder.trim() }
        : {}),
      ...(typeof migrated.paths.whooshFolder === 'string' && migrated.paths.whooshFolder.trim()
        ? { whooshFolder: migrated.paths.whooshFolder.trim() }
        : {}),
    },
    privacy: {
      streamerMode: bool(migrated.privacy.streamerMode, def.privacy.streamerMode),
    },
    debug: {
      verboseLogs: bool(migrated.debug.verboseLogs, def.debug.verboseLogs),
      mockMode: bool(migrated.debug.mockMode, def.debug.mockMode),
    },
    tools: isRecord(migrated.tools) ? migrated.tools : {},
  };

  return ok(out);
}

export function getSettingByPath(settings: AppSettings, path: string): unknown {
  const parts = path.split('.');
  let cur: unknown = settings;
  for (const part of parts) {
    if (!isRecord(cur)) return undefined;
    cur = cur[part];
  }
  return cur;
}

export function setSettingByPath(settings: AppSettings, path: string, value: unknown): AppSettings {
  const copy = JSON.parse(JSON.stringify(settings)) as Record<string, unknown>;
  const parts = path.split('.');
  let cur: Record<string, unknown> = copy;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i] as string;
    if (!isRecord(cur[key])) {
      cur[key] = {};
    }
    cur = cur[key] as Record<string, unknown>;
  }
  const leaf = parts[parts.length - 1];
  if (leaf) {
    cur[leaf] = value;
  }
  const validated = validateSettings(copy);
  return validated.ok ? validated.value : settings;
}
