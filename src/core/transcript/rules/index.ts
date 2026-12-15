// spec: FEATURES §2.5, LOCALIZATION §3.2
import { CJK_RULES } from './cjk';
import { CS_RULES } from './cs';
import { GENERIC_RULES, type LanguageRules } from './generic';
import { PL_RULES } from './pl';
import { SK_RULES } from './sk';
import { TH_RULES } from './th';

export type { LanguageRules };
export { CJK_RULES, CS_RULES, GENERIC_RULES, PL_RULES, SK_RULES, TH_RULES };

export function getLanguageRules(language?: string): LanguageRules {
  if (!language) return GENERIC_RULES;
  const base = language.trim().toLowerCase().split(/[-_]/)[0] ?? '';
  switch (base) {
    case 'pl':
      return PL_RULES;
    case 'cs':
      return CS_RULES;
    case 'sk':
      return SK_RULES;
    case 'zh':
    case 'ja':
    case 'yue':
      return CJK_RULES;
    case 'th':
      return TH_RULES;
    default:
      return GENERIC_RULES;
  }
}
