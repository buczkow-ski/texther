// spec: LOCALIZATION §2, §4
export function formatNumber(value: number, locale: string, opts?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(locale, opts).format(value);
}

export function formatCurrency(amount: number, currency: string, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${formatNumber(amount, locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
  }
}

export function formatDuration(seconds: number, locale: string): string {
  const totalSec = Math.max(0, Math.round(seconds));
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const isPolish = locale.toLowerCase().startsWith('pl');
  const hLabel = isPolish ? 'godz.' : 'h';
  const mLabel = 'min';
  const sLabel = 's';

  if (hours > 0) {
    const minStr = isPolish ? String(minutes) : String(minutes).padStart(2, '0');
    return `${hours} ${hLabel} ${minStr} ${mLabel}`;
  }
  if (minutes > 0) {
    return secs > 0 ? `${minutes} ${mLabel} ${secs} ${sLabel}` : `${minutes} ${mLabel}`;
  }
  return `${secs} ${sLabel}`;
}

export function formatDate(date: Date | string | number, locale: string): string {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  if (locale.toLowerCase().startsWith('pl')) {
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    return `${dd}.${mm}.${yyyy}`;
  }
  return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: '2-digit' }).format(d);
}
