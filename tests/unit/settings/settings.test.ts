// spec: FEATURES §0.6, ARCHITECTURE §7.1, PLAN Phase 1
import { describe, expect, it } from 'vitest';
import { createDefaultSettings } from '../../../src/core/settings/defaults';
import { migrateSettings } from '../../../src/core/settings/migrations';
import { getSettingByPath, setSettingByPath, validateSettings } from '../../../src/core/settings/validate';

describe('ARCHITECTURE §7.1 settings schema, validation, and migrations', () => {
  it('validates default settings cleanly', () => {
    const def = createDefaultSettings();
    const res = validateSettings(def);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.mcp.enabled).toBe(false);
      expect(res.value.ui.language).toBe('auto');
      expect(res.value.ui.busyIndicator).toBe('banner');
    }
  });

  it('migrates v0 flat settings to v1 structured schema', () => {
    const v0 = {
      language: 'pl',
      busyIndicator: 'glow',
      streamerMode: true,
      whisperModel: 'precise',
      searchbarHotkey: 'Opt+Space',
    };
    const migrated = migrateSettings(v0);
    expect(migrated.migratedFrom).toBe(0);
    expect(migrated.data.version).toBe(1);
    expect(migrated.data.ui.language).toBe('pl');
    expect(migrated.data.ui.busyIndicator).toBe('glow');
    expect(migrated.data.privacy.streamerMode).toBe(true);
    expect(migrated.data.transcription.model).toBe('precise');
    expect(migrated.data.hotkeys.searchbar).toBe('Opt+Space');
  });

  it('gets and sets nested settings safely and clamps invalid values', () => {
    const def = createDefaultSettings();
    const updated = setSettingByPath(def, 'ui.toastDurationMs', 999999);
    expect(getSettingByPath(updated, 'ui.toastDurationMs')).toBe(30000);
    const updatedLang = setSettingByPath(updated, 'ui.language', 'pl');
    expect(getSettingByPath(updatedLang, 'ui.language')).toBe('pl');
    expect(validateSettings(null).ok).toBe(false);
  });
});
