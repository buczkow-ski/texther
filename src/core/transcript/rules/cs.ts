// spec: FEATURES §2.5, LOCALIZATION §3.2
import { createBaseLanguageRules, type LanguageRules } from './generic';

export const CS_RULES: LanguageRules = createBaseLanguageRules({
  lang: 'cs',
  noBreakAfterWords: ['k', 's', 'v', 'z', 'o', 'u', 'a', 'i'],
  preferBreakBeforeWords: [
    'že',
    'který',
    'která',
    'které',
    'ale',
    'nebo',
    'protože',
    'když',
    'jestli',
    'aby',
    'však',
    'takže',
  ],
  abbreviations: ['např.', 'atd.', 'tzv.', 'tzn.', 'apod.', 'tj.', 'mj.', 'ul.', 'hod.', 'min.', 'č.', 'str.'],
  units: ['min', 's', 'ms', 'hod', 'hod.', 'h', 'kč', 'czk', 'eur', 'usd', '%', 'km', 'm', 'cm', 'kg', 'g', 'l', 'fps', 'px', 'mb', 'gb'],
});
