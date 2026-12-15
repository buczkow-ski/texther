// spec: FEATURES §7.3 (Fuzzy matcher)
export interface FuzzyMatchResult {
  matched: boolean;
  score: number;
  positions: number[];
}

function isAsciiOnly(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) > 0x7f) return false;
  }
  return true;
}

/**
 * Case- and diacritic-insensitive normalization (fast-path for pure ASCII).
 * Maps Polish ł/Ł → l as well for search convenience.
 */
export function normalizeForSearch(input: string): string {
  if (isAsciiOnly(input)) {
    return input.toLowerCase();
  }
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[łŁ]/g, 'l')
    .toLowerCase();
}

function isSeparatorCode(code: number): boolean {
  return (
    code === 32 || // space
    code === 45 || // -
    code === 95 || // _
    code === 46 || // .
    code === 47 || // /
    code === 58 // :
  );
}

function isUpperAscii(code: number): boolean {
  return code >= 65 && code <= 90;
}

function isLowerAscii(code: number): boolean {
  return code >= 97 && code <= 122;
}

/**
 * Computes subsequence fuzzy score with bonuses for:
 * - first character match (+1.0)
 * - consecutive character runs (+0.8 per consecutive char)
 * - word-start boundaries (+0.7)
 * - camelCase boundaries (+0.6)
 * - exact prefix bonus
 * Minimum threshold: 0.2 * query.length (FEATURES §7.3).
 *
 * Returns 0 if not matched or below threshold.
 */
export function fuzzyScore(
  rawQuery: string,
  rawTarget: string,
  preNormalizedQuery?: string,
  preNormalizedTarget?: string,
): number {
  const q = preNormalizedQuery ?? normalizeForSearch(rawQuery);
  const qLen = q.length;
  if (qLen === 0) return 0;
  const t = preNormalizedTarget ?? normalizeForSearch(rawTarget);
  const tLen = t.length;
  if (tLen === 0 || qLen > tLen) return 0;

  // Quick exact / prefix check for speed
  if (t === q) {
    return qLen * 2.5 + 2.0;
  }

  let qi = 0;
  let score = 0;
  let prevMatchIdx = -2;
  let consecutive = 0;
  const sameLen = rawTarget.length === tLen;

  for (let ti = 0; ti < tLen && qi < qLen; ti++) {
    if (t.charCodeAt(ti) === q.charCodeAt(qi)) {
      let charScore = 0.5;
      if (ti === 0) {
        charScore += 1.0;
      } else {
        const prevCode = t.charCodeAt(ti - 1);
        if (isSeparatorCode(prevCode)) {
          charScore += 0.7;
        } else if (
          sameLen &&
          isUpperAscii(rawTarget.charCodeAt(ti)) &&
          isLowerAscii(rawTarget.charCodeAt(ti - 1))
        ) {
          charScore += 0.6;
        }
      }

      if (ti === prevMatchIdx + 1) {
        consecutive += 1;
        charScore += 0.8 * Math.min(consecutive, 4) * 0.5 + 0.4;
      } else {
        consecutive = 0;
        if (prevMatchIdx >= 0) {
          // Small gap penalty so tighter matches rank above dispersed ones
          const gap = ti - prevMatchIdx - 1;
          charScore -= Math.min(0.35, gap * 0.03);
        }
      }

      score += Math.max(0.1, charScore);
      prevMatchIdx = ti;
      qi += 1;
    }
  }

  if (qi < qLen) return 0;

  // Slight preference for shorter targets (higher match density)
  const densityBonus = (qLen / tLen) * 0.5;
  const total = score + densityBonus;
  const minThreshold = 0.2 * qLen;
  return total >= minThreshold ? total : 0;
}

export function fuzzyMatch(rawQuery: string, rawTarget: string): FuzzyMatchResult {
  const q = normalizeForSearch(rawQuery);
  const qLen = q.length;
  if (qLen === 0) return { matched: false, score: 0, positions: [] };
  const t = normalizeForSearch(rawTarget);
  const tLen = t.length;
  if (tLen === 0 || qLen > tLen) return { matched: false, score: 0, positions: [] };

  const positions: number[] = [];
  let qi = 0;
  for (let ti = 0; ti < tLen && qi < qLen; ti++) {
    if (t.charCodeAt(ti) === q.charCodeAt(qi)) {
      positions.push(ti);
      qi += 1;
    }
  }
  if (qi < qLen) return { matched: false, score: 0, positions: [] };
  const score = fuzzyScore(rawQuery, rawTarget, q, t);
  return {
    matched: score > 0,
    score,
    positions: score > 0 ? positions : [],
  };
}
