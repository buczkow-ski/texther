// spec: FEATURES §9.2–§9.5, PLAN Phase 9 (46 profanity lists, matcher, Scunthorpe, CJK, volume-dip & beep plan)
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CENSOR_LANGUAGES, getCensorLanguage } from '../../../src/core/censor/data/languages';
import {
  compileCustomCensorList,
  matchProfanity,
  parseProfanityList,
  type CensorWordInput,
} from '../../../src/core/censor/match';
import { normalizeCensorToken } from '../../../src/core/censor/normalize';
import { CENSOR_BEEP_TRACK_NAME, planCensorApply } from '../../../src/core/censor/plan';
import { dbToPremiereParam } from '../../../src/core/premiere/volume';
import { STANDARD_FRAME_RATES } from '../../../src/core/time/framerate';

const ROOT = resolve(__dirname, '..', '..', '..');
const PROFANITY_DIR = resolve(ROOT, 'assets', 'profanity');

function mkWords(tokens: string[]): CensorWordInput[] {
  return tokens.map((text, idx) => ({
    id: idx + 1,
    text,
    start: idx * 0.5,
    end: idx * 0.5 + 0.3,
  }));
}

describe('FEATURES §9.3 — 46-language profanity registry & asset files', () => {
  it('registers all 46 languages, each with a UTF-8 file, source/license headers, and entries', () => {
    expect(CENSOR_LANGUAGES).toHaveLength(46);
    expect(getCensorLanguage('pl')?.foldDiacritics).toBe(false);
    expect(getCensorLanguage('vi')?.foldDiacritics).toBe(false);
    expect(getCensorLanguage('en')?.foldDiacritics).toBe(true);
    expect(getCensorLanguage('es')?.foldDiacritics).toBe(true);

    for (const lang of CENSOR_LANGUAGES) {
      const filePath = resolve(PROFANITY_DIR, `${lang.code}.txt`);
      expect(existsSync(filePath), `Missing profanity list for ${lang.code}`).toBe(true);
      const raw = readFileSync(filePath, 'utf8');
      const compiled = parseProfanityList(raw, lang.code);
      expect(compiled.headerSource, `${lang.code}.txt missing Source header`).toBeTruthy();
      expect(compiled.headerLicense, `${lang.code}.txt missing License header`).toBeTruthy();
      const totalRules =
        compiled.exact.size +
        compiled.prefixes.length +
        compiled.contains.length +
        compiled.phrases.length;
      expect(totalRules, `${lang.code}.txt has no entries`).toBeGreaterThan(0);
    }
  });
});

describe('FEATURES §9.3 — Normalization, leetspeak, Scunthorpe allow-list, phrases & CJK', () => {
  it('normalizes leetspeak only when letters are present and supports Turkish locale lowercasing', () => {
    expect(normalizeCensorToken('f4ck!', { lang: 'en' })).toBe('fack');
    expect(normalizeCensorToken('sh1t', { lang: 'en' })).toBe('shit');
    expect(normalizeCensorToken('@sshole', { lang: 'en' })).toBe('asshole');
    expect(normalizeCensorToken('1337', { lang: 'en' })).toBe('1337');
    expect(normalizeCensorToken('IŞIK', { lang: 'tr', foldDiacritics: false })).toBe('ışık');
  });

  it('matches exact, prefix, contains, phrase, leetspeak, and respects allow-list (Scunthorpe)', () => {
    const enRaw = readFileSync(resolve(PROFANITY_DIR, 'en.txt'), 'utf8');
    const enList = parseProfanityList(enRaw, 'en');

    const words = mkWords([
      'Welcome',
      'to',
      'Scunthorpe',
      'you',
      'f*cking',
      'sh1thead',
      'son',
      'of',
      'a',
      'bitch',
      'cunt',
    ]);
    const hits = matchProfanity(words, [enList]);
    const matchedIds = hits.flatMap((h) => h.wordIds);

    // Scunthorpe (id 3) MUST NOT be matched despite *cunt* rule!
    expect(matchedIds).not.toContain(3);
    // sh1thead (id 6) matches shit* via leetspeak
    expect(matchedIds).toContain(6);
    // "son of a bitch" (ids 7..10) matches phrase
    expect(matchedIds).toEqual(expect.arrayContaining([7, 8, 9, 10]));
    // "cunt" (id 11) matches *cunt*
    expect(matchedIds).toContain(11);
  });

  it('matches CJK profanity by substring contains and merges hits within 50 ms', () => {
    const zhRaw = readFileSync(resolve(PROFANITY_DIR, 'zh.txt'), 'utf8');
    const zhList = parseProfanityList(zhRaw, 'zh');
    const words: CensorWordInput[] = [
      { id: 1, text: '你好世界', start: 0, end: 0.4 },
      { id: 2, text: '真是个傻逼啊', start: 0.5, end: 0.9 },
      { id: 3, text: '混蛋东西', start: 0.93, end: 1.3 }, // 30ms gap -> merged
    ];
    const hits = matchProfanity(words, [zhList]);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.wordIds).toEqual([2, 3]);
    expect(hits[0]?.start).toBe(0.5);
    expect(hits[0]?.end).toBe(1.3);
  });

  it('supports custom censor words and allow-list', () => {
    const custom = compileCustomCensorList({
      version: 1,
      words: [
        { text: 'spoiler', mode: 'prefix' },
        { text: 'secret project', mode: 'exact' },
      ],
      allow: ['spoilersafe'],
    });
    const words = mkWords(['No', 'spoilers', 'spoilersafe', 'for', 'secret', 'project']);
    const hits = matchProfanity(words, [custom]);
    expect(hits).toHaveLength(2);
    expect(hits[0]?.wordIds).toEqual([2]);
    expect(hits[1]?.wordIds).toEqual([5, 6]);
  });
});

describe('FEATURES §9.4 — Volume dip 4-key plan, cut & disable fallback, consolidated beep track', () => {
  const rate25 = STANDARD_FRAME_RATES['25']!;

  it('creates 4 volume keys per hit across clips overlapping a cut and consolidates beeps onto one track', () => {
    const hits = [
      { wordIds: [1], start: 1.95, end: 2.15, term: 'shit*', lang: 'en' }, // spans cut at 2.0s
      { wordIds: [5], start: 5.0, end: 5.3, term: 'fuck*', lang: 'en' },
    ];

    const plan = planCensorApply(hits, {
      method: 'volume-dip',
      sound: 'beep',
      paddingMs: 40,
      rampMs: 10,
      dipLevelDb: -40,
      frameRate: rate25,
      audioClips: [
        { nodeId: 'a1-c1', trackIndex: 0, startSec: 0, endSec: 2.0 },
        { nodeId: 'a1-c2', trackIndex: 0, startSec: 2.0, endSec: 8.0 },
      ],
      audioTracks: [
        { index: 0, name: 'A1', locked: false, clips: [{ startSec: 0, endSec: 8.0 }] },
        { index: 1, name: 'A2', locked: false, clips: [] },
      ],
    });

    expect(plan.spans).toHaveLength(2);
    // Clip 1 overlaps hit 1 -> 4 keys; Clip 2 overlaps hit 1 AND hit 2 -> 8 keys
    expect(plan.volumeDips).toHaveLength(2);
    expect(plan.volumeDips[0]?.keys).toHaveLength(4);
    expect(plan.volumeDips[1]?.keys).toHaveLength(8);
    expect(plan.volumeDips[0]?.keys[1]?.value).toBeCloseTo(dbToPremiereParam(-40), 10);

    // Consolidated onto lowest free audio track (A2 = index 1)
    expect(plan.beepTrackIndex).toBe(1);
    expect(plan.needsNewBeepTrack).toBe(false);
    expect(plan.beepTrackName).toBe(CENSOR_BEEP_TRACK_NAME);
    expect(plan.beeps).toHaveLength(2);
    expect(plan.beeps.every((b) => b.trackIndex === 1)).toBe(true);
  });

  it('uses cut & disable volume-mute fallback when trackItemDisabledCap is false and adds new track if busy', () => {
    const hits = [{ wordIds: [1], start: 1.0, end: 1.4, term: 'damn', lang: 'en' }];
    const plan = planCensorApply(hits, {
      method: 'cut-disable',
      sound: 'custom-sfx',
      customSfxDurationSec: 0.2,
      trackItemDisabledCap: false,
      frameRate: rate25,
      audioClips: [{ nodeId: 'a1-c1', trackIndex: 0, startSec: 0, endSec: 4 }],
      audioTracks: [
        { index: 0, name: 'A1', locked: false, clips: [{ startSec: 0, endSec: 4 }] },
      ],
    });

    expect(plan.cutDisables).toHaveLength(1);
    expect(plan.cutDisables[0]?.fallbackMuteByVolume).toBe(true);
    expect(plan.cutDisables[0]?.razorTicks).toHaveLength(2);
    expect(plan.needsNewBeepTrack).toBe(true);
    expect(plan.beepTrackIndex).toBe(1);
    expect(plan.beeps[0]?.loopCount).toBeGreaterThanOrEqual(3);
  });
});
