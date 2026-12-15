// spec: FEATURES §2.5, LOCALIZATION §1
import { createBaseLanguageRules, type LanguageRules } from './generic';

/** Thai has no spaces between words; captions break on whisper token boundaries. */
export const TH_RULES: LanguageRules = createBaseLanguageRules({
  lang: 'th',
  wordJoiner: '',
  splitByChars: false,
  noBreakAfterWords: [],
  preferBreakBeforeWords: ['และ', 'แต่', 'หรือ', 'เพราะ', 'ว่า', 'ที่', 'ซึ่ง', 'ถ้า', 'เมื่อ'],
  abbreviations: ['พ.ศ.', 'ค.ศ.', 'น.', 'กม.', 'ซม.', 'กก.', 'ม.'],
  units: ['นาที', 'วินาที', 'ชั่วโมง', 'บาท', '%', 'กม.', 'ม.', 'กก.'],
});
