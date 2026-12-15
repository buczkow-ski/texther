import { describe, expect, it } from 'vitest';
import {
  applyReelsStyleOverrides,
  getReelsStylePreset,
  POLISH_CAPABLE_FONT_FALLBACKS,
  REELS_STYLE_PRESETS,
  SAFE_AREAS,
} from '../../../src/core/captions/data/reels-styles';

describe('Reels presets', () => {
  it('has unique names, distinct designs and all five categories and highlight modes', () => {
    const styles = REELS_STYLE_PRESETS;
    expect(new Set(styles.map((s) => s.name)).size).toBe(24);
    expect(
      new Set(styles.map(({ font, highlight, fill }) => JSON.stringify([font, highlight, fill]))).size,
    ).toBe(24);
    expect(new Set(styles.map((s) => s.category))).toEqual(
      new Set(['viral', 'bold', 'minimal', 'retro', 'cinematic']),
    );
    expect(new Set(styles.map((s) => s.highlight.style))).toEqual(
      new Set(['color', 'glow', 'underline', 'scale', 'box']),
    );
    expect(getReelsStylePreset('missing')).toBeUndefined();
  });

  it.each(REELS_STYLE_PRESETS)('$id has valid controls and non-mutating overrides', (style) => {
    const original = JSON.stringify(style);
    expect(getReelsStylePreset(style.id)).toBe(style);
    expect(POLISH_CAPABLE_FONT_FALLBACKS).toContain(style.font.family);
    expect(style.font.sizePx).toBeGreaterThanOrEqual(32);
    expect(style.font.sizePx).toBeLessThanOrEqual(120);
    expect(style.position.yPercent).toBeGreaterThanOrEqual(15);
    expect(style.position.yPercent).toBeLessThanOrEqual(90);
    expect(SAFE_AREAS[style.position.safeArea]).toBeDefined();
    for (const color of [style.fill, style.highlight.color, style.keyword.color]) {
      expect(color).toMatch(/^#[a-f0-9]{6}$/i);
    }
    const result = applyReelsStyleOverrides(style, {
      fontSizePx: 99,
      fontFamily: '  Georgia  ',
      yPercent: 37,
      uppercase: false,
      entranceAnimation: 'none',
      fillColor: '#010203',
      highlightColor: '#AABBCC',
    });
    expect(result.font).toEqual({ ...style.font, sizePx: 99, family: 'Georgia' });
    expect(result.position).toEqual({ ...style.position, yPercent: 37 });
    expect(result.uppercase).toBe(false);
    expect(result.entranceAnimation).toBe('none');
    expect(result.fill).toBe('#010203');
    expect(result.gradient).toBeUndefined();
    expect(result.highlight.color).toBe('#AABBCC');
    const changesText = ['color', 'scale'].includes(style.highlight.style);
    expect(result.highlight.textColor).toBe(changesText ? '#AABBCC' : style.highlight.textColor);
    expect(result.highlight.style).toBe(style.highlight.style);
    expect(result.outerStroke).toEqual(style.outerStroke);
    expect(applyReelsStyleOverrides(style, {})).toStrictEqual(style);
    expect(JSON.stringify(style)).toBe(original);
  });

  it('preserves a gradient and all other defaults on unrelated changes', () => {
    const base = getReelsStylePreset('gradient-glow')!;
    const changed = applyReelsStyleOverrides(base, {
      fontFamily: ' ',
      uppercase: true,
      entranceAnimation: 'slide-up',
    });
    expect(changed).toEqual({ ...base, uppercase: true, entranceAnimation: 'slide-up' });
    expect(changed.gradient).toBeDefined();
  });
});
