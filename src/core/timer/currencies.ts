// spec: FEATURES §11.3, LOCALIZATION §4 (54 supported currencies + Intl formatting)
import { formatCurrency } from '../util/format';

export const CURRENCY_CODES = [
  'USD',
  'EUR',
  'GBP',
  'JPY',
  'CNY',
  'CHF',
  'CAD',
  'AUD',
  'NZD',
  'SEK',
  'NOK',
  'DKK',
  'PLN',
  'CZK',
  'HUF',
  'RON',
  'BGN',
  'ISK',
  'TRY',
  'RUB',
  'UAH',
  'ILS',
  'AED',
  'SAR',
  'QAR',
  'KWD',
  'EGP',
  'ZAR',
  'NGN',
  'KES',
  'MAD',
  'INR',
  'PKR',
  'BDT',
  'LKR',
  'IDR',
  'MYR',
  'SGD',
  'THB',
  'VND',
  'PHP',
  'KRW',
  'TWD',
  'HKD',
  'MXN',
  'BRL',
  'ARS',
  'CLP',
  'COP',
  'PEN',
  'UYU',
  'GEL',
  'KZT',
  'RSD',
] as const;

export type CurrencyCode = (typeof CURRENCY_CODES)[number];

const CURRENCY_SET = new Set<string>(CURRENCY_CODES);

export function isCurrencyCode(code: string): code is CurrencyCode {
  return CURRENCY_SET.has(code);
}

export function defaultCurrencyForLocale(locale: string): CurrencyCode {
  const low = locale.toLowerCase();
  if (low.startsWith('pl')) return 'PLN';
  if (low.startsWith('en-gb')) return 'GBP';
  if (low.startsWith('de') || low.startsWith('fr') || low.startsWith('es') || low.startsWith('it') || low.startsWith('nl')) {
    return 'EUR';
  }
  return 'USD';
}

export function formatTimerCurrency(
  amount: number,
  currency: CurrencyCode,
  locale = 'en-US',
): string {
  return formatCurrency(amount, currency, locale);
}
