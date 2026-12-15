// spec: FEATURES §12.3, LOCALIZATION §3.4 (27 languages timestamp vocabulary)

export type NotesLangCode =
  | 'en'
  | 'es'
  | 'fr'
  | 'de'
  | 'it'
  | 'pt'
  | 'nl'
  | 'pl'
  | 'ru'
  | 'uk'
  | 'cs'
  | 'sk'
  | 'ro'
  | 'hu'
  | 'tr'
  | 'sv'
  | 'no'
  | 'da'
  | 'fi'
  | 'el'
  | 'ar'
  | 'he'
  | 'hi'
  | 'ja'
  | 'ko'
  | 'zh'
  | 'id';

export interface TimeWordEntry {
  lang: NotesLangCode;
  hour: readonly string[];
  minute: readonly string[];
  second: readonly string[];
  at: readonly string[];
  rangeConnectors: readonly string[];
  fromWords?: readonly string[];
  /** True for scripts without mandatory word spaces (ja, zh, ko). */
  noSpaceScript?: boolean;
}

export const NOTES_TIME_WORDS: readonly TimeWordEntry[] = [
  {
    lang: 'en',
    hour: ['hours', 'hour', 'hrs', 'hr', 'h'],
    minute: ['minutes', 'minute', 'mins', 'min', 'm'],
    second: ['seconds', 'second', 'secs', 'sec', 's'],
    at: ['around', 'at', '@'],
    rangeConnectors: ['through', 'until', 'to'],
    fromWords: ['from'],
  },
  {
    lang: 'es',
    hour: ['horas', 'hora', 'h'],
    minute: ['minutos', 'minuto', 'min'],
    second: ['segundos', 'segundo', 'seg', 's'],
    at: ['a los', 'en', 'al'],
    rangeConnectors: ['hasta', 'a'],
    fromWords: ['desde', 'de'],
  },
  {
    lang: 'fr',
    hour: ['heures', 'heure', 'h'],
    minute: ['minutes', 'minute', 'min'],
    second: ['secondes', 'seconde', 'sec', 's'],
    at: ['vers', 'à'],
    rangeConnectors: ["jusqu'à", 'à'],
    fromWords: ['de', 'du'],
  },
  {
    lang: 'de',
    hour: ['stunden', 'stunde', 'std', 'h'],
    minute: ['minuten', 'minute', 'min'],
    second: ['sekunden', 'sekunde', 'sek', 's'],
    at: ['bei', 'um', 'ab'],
    rangeConnectors: ['bis'],
    fromWords: ['von'],
  },
  {
    lang: 'it',
    hour: ['ore', 'ora', 'h'],
    minute: ['minuti', 'minuto', 'min'],
    second: ['secondi', 'secondo', 'sec', 's'],
    at: ['verso', 'al', 'a'],
    rangeConnectors: ['fino a', 'a'],
    fromWords: ['da', 'dal'],
  },
  {
    lang: 'pt',
    hour: ['horas', 'hora', 'h'],
    minute: ['minutos', 'minuto', 'min'],
    second: ['segundos', 'segundo', 'seg', 's'],
    at: ['aos', 'em', 'no'],
    rangeConnectors: ['até', 'a'],
    fromWords: ['de', 'do'],
  },
  {
    lang: 'nl',
    hour: ['uur', 'u'],
    minute: ['minuten', 'minuut', 'min'],
    second: ['seconden', 'seconde', 'sec', 's'],
    at: ['rond', 'bij', 'op'],
    rangeConnectors: ['tot'],
    fromWords: ['van'],
  },
  {
    lang: 'pl',
    hour: ['godzina', 'godziny', 'godzin', 'godz', 'h'],
    minute: ['minuta', 'minuty', 'minut', 'min'],
    second: ['sekunda', 'sekundy', 'sekund', 'sek', 's'],
    at: ['około', 'okolo', 'przy', 'na', 'w'],
    rangeConnectors: ['do'],
    fromWords: ['od'],
  },
  {
    lang: 'ru',
    hour: ['часов', 'часа', 'час', 'ч'],
    minute: ['минута', 'минуты', 'минут', 'мин'],
    second: ['секунда', 'секунды', 'секунд', 'сек', 'с'],
    at: ['около', 'на', 'в'],
    rangeConnectors: ['до', 'по'],
    fromWords: ['от', 'с'],
  },
  {
    lang: 'uk',
    hour: ['година', 'години', 'годин', 'год'],
    minute: ['хвилина', 'хвилини', 'хвилин', 'хв'],
    second: ['секунда', 'секунди', 'секунд', 'сек', 'с'],
    at: ['близько', 'на', 'о'],
    rangeConnectors: ['до'],
    fromWords: ['від', 'з'],
  },
  {
    lang: 'cs',
    hour: ['hodina', 'hodiny', 'hodin', 'h'],
    minute: ['minuta', 'minuty', 'minut', 'min'],
    second: ['sekunda', 'sekundy', 'sekund', 's'],
    at: ['kolem', 'na', 'v'],
    rangeConnectors: ['do'],
    fromWords: ['od'],
  },
  {
    lang: 'sk',
    hour: ['hodina', 'hodiny', 'hodín', 'h'],
    minute: ['minúta', 'minúty', 'minút', 'min'],
    second: ['sekunda', 'sekundy', 'sekúnd', 's'],
    at: ['okolo', 'na', 'v'],
    rangeConnectors: ['do'],
    fromWords: ['od'],
  },
  {
    lang: 'ro',
    hour: ['oră', 'ore', 'h'],
    minute: ['minute', 'minut', 'min'],
    second: ['secunde', 'secundă', 'sec', 's'],
    at: ['pe la', 'la', 'în'],
    rangeConnectors: ['până la'],
    fromWords: ['de la'],
  },
  {
    lang: 'hu',
    hour: ['óra', 'ó'],
    minute: ['perc', 'p'],
    second: ['másodperc', 'mp'],
    at: ['-nál', '-nél', 'kb'],
    rangeConnectors: ['-ig'],
    fromWords: ['-tól', '-től'],
  },
  {
    lang: 'tr',
    hour: ['saat', 'sa'],
    minute: ['dakika', 'dk'],
    second: ['saniye', 'sn'],
    at: ["'de", "'da", 'civarı'],
    rangeConnectors: ['-e kadar', 'ile'],
  },
  {
    lang: 'sv',
    hour: ['timmar', 'timme', 'tim', 'h'],
    minute: ['minuter', 'minut', 'min'],
    second: ['sekunder', 'sekund', 'sek', 's'],
    at: ['vid', 'på'],
    rangeConnectors: ['till'],
    fromWords: ['från'],
  },
  {
    lang: 'no',
    hour: ['timer', 'time', 't'],
    minute: ['minutter', 'minutt', 'min'],
    second: ['sekunder', 'sekund', 'sek', 's'],
    at: ['ved', 'på'],
    rangeConnectors: ['til'],
    fromWords: ['fra'],
  },
  {
    lang: 'da',
    hour: ['timer', 'time', 't'],
    minute: ['minutter', 'minutt', 'min'],
    second: ['sekunder', 'sekund', 'sek', 's'],
    at: ['ved', 'på'],
    rangeConnectors: ['til'],
    fromWords: ['fra'],
  },
  {
    lang: 'fi',
    hour: ['tuntia', 'tunti', 't'],
    minute: ['minuuttia', 'minuutti', 'min'],
    second: ['sekuntia', 'sekunti', 's'],
    at: ['kohdassa'],
    rangeConnectors: ['-'],
  },
  {
    lang: 'el',
    hour: ['ώρες', 'ώρα'],
    minute: ['λεπτά', 'λεπτό', 'λ'],
    second: ['δευτερόλεπτα', 'δευτερόλεπτο', 'δευτ'],
    at: ['στο', 'στα'],
    rangeConnectors: ['μέχρι', 'έως'],
    fromWords: ['από'],
  },
  {
    lang: 'ar',
    hour: ['ساعات', 'ساعة'],
    minute: ['دقائق', 'دقيقة', 'د'],
    second: ['ثوان', 'ثانية', 'ث'],
    at: ['عند', 'في'],
    rangeConnectors: ['إلى', 'حتى'],
    fromWords: ['من'],
  },
  {
    lang: 'he',
    hour: ['שעות', 'שעה'],
    minute: ['דקות', 'דקה'],
    second: ['שניות', 'שנייה'],
    at: ['ב-'],
    rangeConnectors: ['עד'],
    fromWords: ['מ-'],
  },
  {
    lang: 'hi',
    hour: ['घंटा', 'घंटे'],
    minute: ['मिनट'],
    second: ['सेकंड'],
    at: ['पर'],
    rangeConnectors: ['से', 'तक'],
  },
  {
    lang: 'ja',
    hour: ['時間', '時'],
    minute: ['分'],
    second: ['秒'],
    at: ['で', 'に'],
    rangeConnectors: ['から', '〜', '～'],
    noSpaceScript: true,
  },
  {
    lang: 'ko',
    hour: ['시간', '시'],
    minute: ['분'],
    second: ['초'],
    at: ['에'],
    rangeConnectors: ['부터', '까지', '~'],
    noSpaceScript: true,
  },
  {
    lang: 'zh',
    hour: ['小时', '小時', '时', '時'],
    minute: ['分钟', '分鐘', '分'],
    second: ['秒'],
    at: ['在'],
    rangeConnectors: ['到', '至', '~'],
    fromWords: ['从', '從'],
    noSpaceScript: true,
  },
  {
    lang: 'id',
    hour: ['jam'],
    minute: ['menit', 'mnt'],
    second: ['detik', 'dtk'],
    at: ['menit ke-', 'pada', 'di'],
    rangeConnectors: ['sampai', 'hingga'],
    fromWords: ['dari'],
  },
] as const;

const TIME_WORD_MAP = new Map<NotesLangCode, TimeWordEntry>(
  NOTES_TIME_WORDS.map((e) => [e.lang, e]),
);

export const ALL_NOTES_LANG_CODES: readonly NotesLangCode[] = NOTES_TIME_WORDS.map((e) => e.lang);

export function getTimeWords(lang: NotesLangCode): TimeWordEntry {
  return TIME_WORD_MAP.get(lang)!;
}
