// spec: FEATURES §2.5, LOCALIZATION §3.2
import { createBaseLanguageRules, type LanguageRules } from './generic';

export const SK_RULES: LanguageRules = createBaseLanguageRules({
  lang: 'sk',
  noBreakAfterWords: ['k', 's', 'v', 'z', 'o', 'u', 'a', 'i'],
  preferBreakBeforeWords: [
    'že',
    'ktorý',
    'ktorá',
    'ktoré',
    'ale',
    'alebo',
    'pretože',
    'keď',
    'ak',
    'aby',
    'však',
    'takže',
  ],
  abbreviations: ['napr.', 'atď.', 'tzv.', 'tzn.', 'apod.', 'tj.', 'ul.', 'hod.', 'min.', 'č.', 'str.'],
  units: ['min', 's', 'ms', 'hod', 'hod.', 'h', 'eur', '€', 'usd', '%', 'km', 'm', 'cm', 'kg', 'g', 'l', 'fps', 'px', 'mb', 'gb'],
});
