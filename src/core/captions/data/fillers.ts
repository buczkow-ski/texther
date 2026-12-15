// spec: FEATURES §1.2, LOCALIZATION §1, §3.4
export interface LanguageFillers {
  readonly auto: readonly string[];
  readonly soft: readonly string[];
}

/** 12 supported v1 filler-word languages (including Polish per LOCALIZATION §3.4). */
export const FILLER_WORDS: Readonly<Record<string, LanguageFillers>> = {
  en: {
    auto: ['um', 'uh', 'erm', 'er', 'ah', 'ahh', 'hmm', 'mm', 'mmm', 'uhh', 'umm', 'mhm', 'uh-huh'],
    soft: ['like', 'you know', 'basically', 'literally', 'actually', 'sort of', 'kind of', 'i mean'],
  },
  es: {
    auto: ['eh', 'em', 'este', 'mmm', 'hmm', 'ah', 'uh'],
    soft: ['o sea', 'bueno', 'pues', 'entonces', 'como que', 'digamos', 'tipo'],
  },
  fr: {
    auto: ['euh', 'heu', 'hmm', 'mmm', 'bah', 'ben', 'ah'],
    soft: ['du coup', 'en fait', 'genre', 'voilà', 'quoi', 'tu vois', 'disons'],
  },
  de: {
    auto: ['äh', 'ähm', 'öhm', 'hm', 'hmm', 'mmm', 'ah'],
    soft: ['also', 'halt', 'sozusagen', 'irgendwie', 'quasi', 'eigentlich', 'na ja'],
  },
  it: {
    auto: ['eh', 'ehm', 'mmm', 'hmm', 'mah', 'bah', 'ah'],
    soft: ['cioè', 'allora', 'praticamente', 'diciamo', 'tipo', 'insomma', 'ecco'],
  },
  pt: {
    auto: ['é', 'eh', 'hm', 'hmm', 'mmm', 'ah', 'uh'],
    soft: ['tipo', 'né', 'então', 'assim', 'quer dizer', 'na verdade', 'meio que'],
  },
  nl: {
    auto: ['eh', 'uh', 'uhm', 'ehm', 'hmm', 'mmm'],
    soft: ['zeg maar', 'eigenlijk', 'gewoon', 'dus', 'nou', 'weet je'],
  },
  pl: {
    auto: ['yyy', 'eee', 'eem', 'mmm', 'hmm', 'yy', 'ee', 'ehm', 'uhm', 'yhm', 'aaa'],
    soft: [
      'no',
      'znaczy',
      'jakby',
      'w sensie',
      'tak jakby',
      'po prostu',
      'w sumie',
      'generalnie',
      'no nie',
      'wiesz',
    ],
  },
  ru: {
    auto: ['ээ', 'эээ', 'эм', 'мм', 'ммм', 'хм', 'ага', 'угу'],
    soft: ['ну', 'типа', 'короче', 'как бы', 'в общем', 'значит', 'собственно', 'вот'],
  },
  tr: {
    auto: ['ee', 'eee', 'ıı', 'ııı', 'mm', 'mmm', 'hm', 'hmm'],
    soft: ['yani', 'şey', 'işte', 'hani', 'falan', 'aslında', 'mesela'],
  },
  ja: {
    auto: ['えー', 'えーと', 'えっと', 'あの', 'あのー', 'うーん', 'まあ'],
    soft: ['なんか', 'というか', 'やっぱり', 'とりあえず', 'ちょっと'],
  },
  zh: {
    auto: ['嗯', '呃', '啊', '额', '唔', '噢'],
    soft: ['那个', '就是', '然后', '其实', '怎么说', '反正', '对吧'],
  },
};

export const FILLER_LANGUAGES: readonly string[] = Object.keys(FILLER_WORDS);

function normalizeFillerToken(word: string): string {
  return word
    .trim()
    .toLocaleLowerCase()
    .replace(/^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu, '');
}

export function getFillers(language: string): LanguageFillers {
  const base = language.trim().toLowerCase().split(/[-_]/)[0] ?? '';
  return FILLER_WORDS[base] ?? { auto: [], soft: [] };
}

export function isAutoFiller(word: string, language: string): boolean {
  const norm = normalizeFillerToken(word);
  if (!norm) return false;
  return getFillers(language).auto.includes(norm);
}

export function isSoftFiller(word: string, language: string): boolean {
  const norm = normalizeFillerToken(word);
  if (!norm) return false;
  return getFillers(language).soft.includes(norm);
}
