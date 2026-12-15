// spec: FEATURES §1.4.1, §1.4.3, LOCALIZATION §3.2–§3.4, PLAN Phase 6
import { describe, expect, it } from 'vitest';
import { FILLER_LANGUAGES, isAutoFiller, isSoftFiller } from '../../../src/core/captions/data/fillers';
import {
  clampBoxToSafeArea,
  getReelsStylePreset,
  POLISH_CAPABLE_FONT_FALLBACKS,
  REELS_STYLE_PRESETS,
  SAFE_AREAS,
} from '../../../src/core/captions/data/reels-styles';
import {
  buildCards,
  cardStates,
  type CaptionWord,
} from '../../../src/core/captions/reels-layout';
import { STANDARD_FRAME_RATES } from '../../../src/core/time/framerate';
import { secondsToTicks, ticksToSeconds } from '../../../src/core/time/ticks';

const FPS30 = STANDARD_FRAME_RATES['30']!;

function cw(
  id: number,
  text: string,
  start: number,
  end: number,
  extra?: Partial<CaptionWord>,
): CaptionWord {
  return { id, text, start, end, keyword: false, ...extra };
}

describe('FEATURES §1.4 Reels layout (buildCards, cardStates, styles, safe areas, fillers)', () => {
  it('breaks cards on punctuation, pauses, char limits, and respects hold/min durations & frame snapping', () => {
    const words: CaptionWord[] = [
      cw(0, 'Hello', 0.0, 0.3),
      cw(1, 'world!', 0.32, 0.65, { keyword: true }), // punctuation break
      cw(2, 'Next', 0.7, 0.95),
      cw(3, 'card', 0.98, 1.25),
      cw(4, 'after', 2.0, 2.3), // 750ms pause >= 350ms -> new card
      cw(5, 'uh', 2.32, 2.48, { hidden: true }), // hidden filler excluded
      cw(6, 'now', 2.55, 3.0, {
        embed: { kind: 'image', path: '/img.png', placement: 'above', scale: 1 },
      }),
    ];

    const cards = buildCards(
      words,
      {
        maxWordsPerCard: 3,
        maxCharsPerLine: 16,
        maxLines: 2,
        breakOnPunctuation: true,
        breakOnPauseMs: 350,
        minCardMs: 400,
        holdLastWordMs: 150,
        uppercase: false,
      },
      FPS30,
      'en',
    );

    expect(cards).toHaveLength(3);
    expect(cards[0]!.wordIds).toEqual([0, 1]);
    expect(cards[1]!.wordIds).toEqual([2, 3]);
    expect(cards[2]!.wordIds).toEqual([4, 6]); // hidden word 5 omitted
    expect(cards[2]!.embeds).toHaveLength(1);

    // Frame-snapped and non-overlapping
    for (let i = 0; i < cards.length; i++) {
      const c = cards[i]!;
      expect(c.end).toBeGreaterThanOrEqual(c.start);
      expect(ticksToSeconds(secondsToTicks(c.start, FPS30, 'nearest'))).toBeCloseTo(c.start, 6);
      expect(ticksToSeconds(secondsToTicks(c.end, FPS30, 'nearest'))).toBeCloseTo(c.end, 6);
      if (i > 0) {
        expect(c.start).toBeGreaterThanOrEqual(cards[i - 1]!.end - 1e-9);
      }
    }

    // Hold last word applied on card 2 (3.0s + 150ms = 4.5 frames @ 30fps -> snaps to 5 frames = 3.1667s)
    expect(cards[2]!.end).toBeCloseTo(3 + 5 / 30, 5);

    // cardStates produces exactly 1 state per visible word
    const states = cardStates(cards);
    expect(states).toHaveLength(6);
    expect(states.map((s) => s.activeWordId)).toEqual([0, 1, 2, 3, 4, 6]);
    for (let i = 1; i < states.length; i++) {
      expect(states[i]!.start).toBeGreaterThanOrEqual(states[i - 1]!.end - 1e-9);
    }
  });

  it('applies Polish uppercase cleanly and avoids Polish sierotki in Reels cards', () => {
    const words: CaptionWord[] = [
      cw(0, 'zażółć', 0.0, 0.3),
      cw(1, 'gęślą', 0.32, 0.6),
      cw(2, 'w', 0.62, 0.72),
      cw(3, 'Łodzi', 0.75, 1.1),
    ];
    const cards = buildCards(
      words,
      { maxWordsPerCard: 3, maxCharsPerLine: 18, maxLines: 2, uppercase: true, language: 'pl' },
      FPS30,
      'pl',
    );
    const allText = cards.flatMap((c) => c.lines.flatMap((l) => l.words.map((w) => w.text)));
    expect(allText).toEqual(['ZAŻÓŁĆ', 'GĘŚLĄ', 'W', 'ŁODZI']);
    // Card 0 must NOT end with hanging 'W'
    const card0Last = cards[0]!.lines[cards[0]!.lines.length - 1]!.words.slice(-1)[0]!.text;
    expect(card0Last).not.toBe('W');
  });

  it('ships all 24 Reels style presets with Polish-capable fonts, safe areas, and 12 filler languages', () => {
    expect(REELS_STYLE_PRESETS).toHaveLength(24);
    const expectedIds = [
      'bold-pop',
      'clean-white',
      'boxed-amber',
      'karaoke-green',
      'neon',
      'minimal-lower',
      'stroke-heavy',
      'subtle-shadow',
      'punch-pop',
      'highlighter-box',
      'comic-heavy',
      'glass-pill',
      'cyber-neon',
      'podcast-clean',
      'editorial-serif',
      'typewriter-mono',
      'fire-outline',
      'dual-tone',
      'documentary-bar',
      'gradient-glow',
      'viral-impact',
      'retro-vhs',
      'minimal-studio',
      'bold-split',
    ];
    for (const id of expectedIds) {
      const preset = getReelsStylePreset(id);
      expect(preset).toBeDefined();
      expect(POLISH_CAPABLE_FONT_FALLBACKS).toContain(preset!.font.family);
    }

    // Safe area clamping (1080x1920 TikTok safe area: top 0.12, bottom 0.20, right 0.15)
    expect(SAFE_AREAS.tiktok).toEqual({ top: 0.12, bottom: 0.2, left: 0, right: 0.15 });
    const clamped = clampBoxToSafeArea(
      { x: 900, y: 1800, width: 400, height: 200 },
      { width: 1080, height: 1920 },
      'tiktok',
    );
    expect(clamped.x + clamped.width).toBeLessThanOrEqual(1080 * (1 - 0.15) + 1e-6);
    expect(clamped.y + clamped.height).toBeLessThanOrEqual(1920 * (1 - 0.2) + 1e-6);

    // Fillers: 12 languages incl. Polish auto & soft fillers
    expect(FILLER_LANGUAGES).toHaveLength(12);
    for (const f of ['yyy', 'eee', 'eem', 'mmm', 'hmm']) {
      expect(isAutoFiller(f, 'pl')).toBe(true);
    }
    for (const sf of ['no', 'znaczy', 'jakby', 'w sensie', 'po prostu']) {
      expect(isSoftFiller(sf, 'pl')).toBe(true);
      expect(isAutoFiller(sf, 'pl')).toBe(false);
    }
  });
});
