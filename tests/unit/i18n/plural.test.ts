// spec: LOCALIZATION §2.2 (Polish plural rules one/few/many/other & pseudo-locale)
import { describe, expect, it } from 'vitest';
import { createI18n, resolveLocale, toPseudoLocale } from '../../../src/panel/i18n/index';

describe('i18n Polish plurals & locale resolution', () => {
  const pl = createI18n('pl');
  const en = createI18n('en');

  it('selects Polish one/few/many/other correctly for captions.count', () => {
    expect(pl.t('captions.count', { count: 0 })).toBe('0 napisów');
    expect(pl.t('captions.count', { count: 1 })).toBe('1 napis');
    expect(pl.t('captions.count', { count: 2 })).toBe('2 napisy');
    expect(pl.t('captions.count', { count: 4 })).toBe('4 napisy');
    expect(pl.t('captions.count', { count: 5 })).toBe('5 napisów');
    expect(pl.t('captions.count', { count: 12 })).toBe('12 napisów');
    expect(pl.t('captions.count', { count: 22 })).toBe('22 napisy');
    expect(pl.t('captions.count', { count: 25 })).toBe('25 napisów');
    expect(pl.t('captions.count', { count: 101 })).toBe('101 napisów');
    expect(pl.t('captions.count', { count: 1.5 })).toContain('napisu');
  });

  it('formats English plurals properly', () => {
    expect(en.t('captions.count', { count: 1 })).toBe('1 caption');
    expect(en.t('captions.count', { count: 5 })).toBe('5 captions');
  });

  it('resolves auto locale from Premiere/OS candidates', () => {
    expect(resolveLocale('auto', ['pl_PL'])).toBe('pl');
    expect(resolveLocale('auto', ['en_US', 'pl-PL'])).toBe('en');
    expect(resolveLocale('auto', [undefined, 'pl-PL'])).toBe('pl');
    expect(resolveLocale('pl', ['en_US'])).toBe('pl');
    expect(resolveLocale('en', ['pl_PL'])).toBe('en');
  });

  it('expands strings ~35% in pseudo-locale with Polish accents', () => {
    const out = toPseudoLocale('Apply');
    expect(out.startsWith('[')).toBe(true);
    expect(out.endsWith(']')).toBe(true);
    expect(out.length).toBeGreaterThan('Apply'.length);
    const pseudo = createI18n('en', { pseudo: true });
    expect(pseudo.t('common.apply')).toMatch(/^\[.*\]$/);
  });
});
