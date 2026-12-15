// spec: FEATURES §3.2, MCP_INTEGRATION §6.1
import { describe, expect, it } from 'vitest';
import { interpolateWords } from '../../../src/core/captions/interpolate-words';

describe('FEATURES §3.2 interpolateWords (proportional char-count timing)', () => {
  it('distributes timing proportionally to character counts with exact start and end', () => {
    // "Hi" (2) + "Premiere" (8) = 10 chars over 1.0s -> 0.2s and 0.8s
    const words = interpolateWords('Hi Premiere', 1.0, 2.0);
    expect(words).toHaveLength(2);
    expect(words[0]!.text).toBe('Hi');
    expect(words[0]!.start).toBe(1.0);
    expect(words[0]!.end).toBeCloseTo(1.2, 3);
    expect(words[1]!.text).toBe('Premiere');
    expect(words[1]!.start).toBeCloseTo(1.2, 3);
    expect(words[1]!.end).toBe(2.0);
  });

  it('handles multi-line Polish text and CJK text cleanly', () => {
    const pl = interpolateWords('Zażółć\ngęślą jaźń', 0.5, 3.5, { language: 'pl', startIndex: 10 });
    expect(pl.map((w) => w.i)).toEqual([10, 11, 12]);
    expect(pl[0]!.start).toBe(0.5);
    expect(pl[2]!.end).toBe(3.5);
    for (let i = 1; i < pl.length; i++) {
      expect(pl[i]!.start).toBeGreaterThanOrEqual(pl[i - 1]!.end);
    }

    const zh = interpolateWords('测试字幕。', 0, 2.0, { language: 'zh' });
    expect(zh.map((w) => w.text)).toEqual(['测', '试', '字', '幕。']);
    expect(zh[0]!.start).toBe(0);
    expect(zh[zh.length - 1]!.end).toBe(2.0);
  });

  it('returns empty array for blank input', () => {
    expect(interpolateWords('   \n  ', 0, 1)).toEqual([]);
  });
});
