// spec: FEATURES §9.3, LOCALIZATION §3.4 (46 profanity languages registry)

export interface CensorLanguageInfo {
  code: string;
  name: string;
  nativeName: string;
  /** Whether primary matching folds diacritics. OFF for pl and vi (FEATURES §9.3, LOCALIZATION §3.4). */
  foldDiacritics: boolean;
  /** For Polish: second-pass ASCII match without folding ł→l, against ASCII-only list entries. */
  secondPassAsciiFold: boolean;
  /** CJK / Thai scripts use substring contains matching on multi-character whisper words. */
  cjkOrThai: boolean;
  source: 'ldnoobw' | 'community';
}

export const CENSOR_LANGUAGES: readonly CensorLanguageInfo[] = [
  { code: 'en', name: 'English', nativeName: 'English', foldDiacritics: true, secondPassAsciiFold: false, cjkOrThai: false, source: 'ldnoobw' },
  { code: 'es', name: 'Spanish', nativeName: 'Español', foldDiacritics: true, secondPassAsciiFold: false, cjkOrThai: false, source: 'ldnoobw' },
  { code: 'fr', name: 'French', nativeName: 'Français', foldDiacritics: true, secondPassAsciiFold: false, cjkOrThai: false, source: 'ldnoobw' },
  { code: 'de', name: 'German', nativeName: 'Deutsch', foldDiacritics: true, secondPassAsciiFold: false, cjkOrThai: false, source: 'ldnoobw' },
  { code: 'it', name: 'Italian', nativeName: 'Italiano', foldDiacritics: true, secondPassAsciiFold: false, cjkOrThai: false, source: 'ldnoobw' },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português', foldDiacritics: true, secondPassAsciiFold: false, cjkOrThai: false, source: 'ldnoobw' },
  { code: 'nl', name: 'Dutch', nativeName: 'Nederlands', foldDiacritics: true, secondPassAsciiFold: false, cjkOrThai: false, source: 'ldnoobw' },
  { code: 'pl', name: 'Polish', nativeName: 'Polski', foldDiacritics: false, secondPassAsciiFold: true, cjkOrThai: false, source: 'ldnoobw' },
  { code: 'ru', name: 'Russian', nativeName: 'Русский', foldDiacritics: false, secondPassAsciiFold: false, cjkOrThai: false, source: 'ldnoobw' },
  { code: 'uk', name: 'Ukrainian', nativeName: 'Українська', foldDiacritics: false, secondPassAsciiFold: false, cjkOrThai: false, source: 'community' },
  { code: 'cs', name: 'Czech', nativeName: 'Čeština', foldDiacritics: true, secondPassAsciiFold: false, cjkOrThai: false, source: 'ldnoobw' },
  { code: 'sk', name: 'Slovak', nativeName: 'Slovenčina', foldDiacritics: true, secondPassAsciiFold: false, cjkOrThai: false, source: 'community' },
  { code: 'sl', name: 'Slovenian', nativeName: 'Slovenščina', foldDiacritics: true, secondPassAsciiFold: false, cjkOrThai: false, source: 'community' },
  { code: 'hr', name: 'Croatian', nativeName: 'Hrvatski', foldDiacritics: true, secondPassAsciiFold: false, cjkOrThai: false, source: 'community' },
  { code: 'sr', name: 'Serbian', nativeName: 'Српски', foldDiacritics: false, secondPassAsciiFold: false, cjkOrThai: false, source: 'community' },
  { code: 'bs', name: 'Bosnian', nativeName: 'Bosanski', foldDiacritics: true, secondPassAsciiFold: false, cjkOrThai: false, source: 'community' },
  { code: 'bg', name: 'Bulgarian', nativeName: 'Български', foldDiacritics: false, secondPassAsciiFold: false, cjkOrThai: false, source: 'community' },
  { code: 'ro', name: 'Romanian', nativeName: 'Română', foldDiacritics: true, secondPassAsciiFold: false, cjkOrThai: false, source: 'community' },
  { code: 'hu', name: 'Hungarian', nativeName: 'Magyar', foldDiacritics: true, secondPassAsciiFold: false, cjkOrThai: false, source: 'ldnoobw' },
  { code: 'el', name: 'Greek', nativeName: 'Ελληνικά', foldDiacritics: true, secondPassAsciiFold: false, cjkOrThai: false, source: 'community' },
  { code: 'tr', name: 'Turkish', nativeName: 'Türkçe', foldDiacritics: true, secondPassAsciiFold: false, cjkOrThai: false, source: 'ldnoobw' },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', foldDiacritics: false, secondPassAsciiFold: false, cjkOrThai: false, source: 'ldnoobw' },
  { code: 'fa', name: 'Persian', nativeName: 'فارسی', foldDiacritics: false, secondPassAsciiFold: false, cjkOrThai: false, source: 'ldnoobw' },
  { code: 'he', name: 'Hebrew', nativeName: 'עברית', foldDiacritics: false, secondPassAsciiFold: false, cjkOrThai: false, source: 'community' },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', foldDiacritics: false, secondPassAsciiFold: false, cjkOrThai: false, source: 'ldnoobw' },
  { code: 'ur', name: 'Urdu', nativeName: 'اردو', foldDiacritics: false, secondPassAsciiFold: false, cjkOrThai: false, source: 'community' },
  { code: 'bn', name: 'Bengali', nativeName: 'বাংলা', foldDiacritics: false, secondPassAsciiFold: false, cjkOrThai: false, source: 'community' },
  { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்', foldDiacritics: false, secondPassAsciiFold: false, cjkOrThai: false, source: 'community' },
  { code: 'te', name: 'Telugu', nativeName: 'తెలుగు', foldDiacritics: false, secondPassAsciiFold: false, cjkOrThai: false, source: 'community' },
  { code: 'mr', name: 'Marathi', nativeName: 'मराठी', foldDiacritics: false, secondPassAsciiFold: false, cjkOrThai: false, source: 'community' },
  { code: 'th', name: 'Thai', nativeName: 'ไทย', foldDiacritics: false, secondPassAsciiFold: false, cjkOrThai: true, source: 'ldnoobw' },
  { code: 'vi', name: 'Vietnamese', nativeName: 'Tiếng Việt', foldDiacritics: false, secondPassAsciiFold: false, cjkOrThai: false, source: 'community' },
  { code: 'id', name: 'Indonesian', nativeName: 'Bahasa Indonesia', foldDiacritics: true, secondPassAsciiFold: false, cjkOrThai: false, source: 'community' },
  { code: 'ms', name: 'Malay', nativeName: 'Bahasa Melayu', foldDiacritics: true, secondPassAsciiFold: false, cjkOrThai: false, source: 'community' },
  { code: 'tl', name: 'Tagalog', nativeName: 'Tagalog', foldDiacritics: true, secondPassAsciiFold: false, cjkOrThai: false, source: 'ldnoobw' },
  { code: 'zh', name: 'Chinese', nativeName: '中文', foldDiacritics: false, secondPassAsciiFold: false, cjkOrThai: true, source: 'ldnoobw' },
  { code: 'ja', name: 'Japanese', nativeName: '日本語', foldDiacritics: false, secondPassAsciiFold: false, cjkOrThai: true, source: 'ldnoobw' },
  { code: 'ko', name: 'Korean', nativeName: '한국어', foldDiacritics: false, secondPassAsciiFold: false, cjkOrThai: true, source: 'ldnoobw' },
  { code: 'sv', name: 'Swedish', nativeName: 'Svenska', foldDiacritics: true, secondPassAsciiFold: false, cjkOrThai: false, source: 'ldnoobw' },
  { code: 'no', name: 'Norwegian', nativeName: 'Norsk', foldDiacritics: true, secondPassAsciiFold: false, cjkOrThai: false, source: 'ldnoobw' },
  { code: 'da', name: 'Danish', nativeName: 'Dansk', foldDiacritics: true, secondPassAsciiFold: false, cjkOrThai: false, source: 'ldnoobw' },
  { code: 'fi', name: 'Finnish', nativeName: 'Suomi', foldDiacritics: true, secondPassAsciiFold: false, cjkOrThai: false, source: 'ldnoobw' },
  { code: 'et', name: 'Estonian', nativeName: 'Eesti', foldDiacritics: true, secondPassAsciiFold: false, cjkOrThai: false, source: 'community' },
  { code: 'lv', name: 'Latvian', nativeName: 'Latviešu', foldDiacritics: true, secondPassAsciiFold: false, cjkOrThai: false, source: 'community' },
  { code: 'lt', name: 'Lithuanian', nativeName: 'Lietuvių', foldDiacritics: true, secondPassAsciiFold: false, cjkOrThai: false, source: 'community' },
  { code: 'ca', name: 'Catalan', nativeName: 'Català', foldDiacritics: true, secondPassAsciiFold: false, cjkOrThai: false, source: 'community' },
] as const;

const LANGUAGE_MAP = new Map<string, CensorLanguageInfo>(
  CENSOR_LANGUAGES.map((l) => [l.code, l]),
);

export function getCensorLanguage(code: string): CensorLanguageInfo | undefined {
  return LANGUAGE_MAP.get(code.toLowerCase());
}

export function isSupportedCensorLanguage(code: string): boolean {
  return LANGUAGE_MAP.has(code.toLowerCase());
}
