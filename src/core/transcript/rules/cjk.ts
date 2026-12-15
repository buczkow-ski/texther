// spec: FEATURES §2.5, LOCALIZATION §1
import { createBaseLanguageRules, type LanguageRules } from './generic';

const CLOSING_CJK_PUNCT = new Set(['。', '，', '、', '！', '？', '；', '：', '」', '』', '）', '】', '》', '〉', '”', '’', '.', ',', '!', '?']);
const OPENING_CJK_PUNCT = new Set(['「', '『', '（', '【', '《', '〈', '“', '‘']);

export const CJK_RULES: LanguageRules = createBaseLanguageRules({
  lang: 'cjk',
  wordJoiner: '',
  splitByChars: true,
  noBreakAfterWords: [],
  preferBreakBeforeWords: [],
  abbreviations: [],
  units: ['秒', '分', '時', '時間', '円', '元', '%', 'km', 'm', 'kg'],
  keepTogetherExtra(prevText: string, nextText: string): boolean {
    const lastPrev = prevText.slice(-1);
    const firstNext = nextText.slice(0, 1);
    if (OPENING_CJK_PUNCT.has(lastPrev)) return true;
    if (CLOSING_CJK_PUNCT.has(firstNext)) return true;
    return false;
  },
});
