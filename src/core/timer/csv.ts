// spec: FEATURES §11.4, LOCALIZATION §4 (RFC 4180 CSV + Excel Polish `;` decimal comma + UTF-8 BOM)
import type { TimerReport } from './reports';

export type TimerCsvVariant = 'standard' | 'excel-pl';

export interface TimerCsvOptions {
  variant?: TimerCsvVariant;
  streamerMode?: boolean;
}

export const TIMER_CSV_HEADERS = [
  'date',
  'start',
  'end',
  'durationMin',
  'project',
  'client',
  'category',
  'tags',
  'app',
  'billable',
  'rate',
  'currency',
  'earnings',
  'note',
] as const;

const UTF8_BOM = '\uFEFF';

function formatCsvNumber(val: number | null, decimalComma: boolean): string {
  if (val === null) return '';
  const s = val.toFixed(2);
  return decimalComma ? s.replace('.', ',') : s;
}

function escapeCsvField(value: string, separator: string): string {
  if (
    value.includes(separator) ||
    value.includes('"') ||
    value.includes('\n') ||
    value.includes('\r')
  ) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * Exports a `TimerReport` as RFC 4180 CSV with UTF-8 BOM (always written so Excel
 * opens Polish diacritics cleanly).
 * - `standard`: comma separator, dot decimal.
 * - `excel-pl`: semicolon `;` separator, decimal comma `,`.
 */
export function exportTimerCsv(report: TimerReport, opts: TimerCsvOptions = {}): string {
  const variant = opts.variant ?? 'standard';
  const separator = variant === 'excel-pl' ? ';' : ',';
  const decimalComma = variant === 'excel-pl';
  const mask = Boolean(opts.streamerMode);

  const lines: string[] = [];
  lines.push(TIMER_CSV_HEADERS.join(separator));

  for (const r of report.rows) {
    const fields = [
      r.date,
      r.start,
      r.end,
      formatCsvNumber(r.durationMin, decimalComma),
      r.project,
      mask && r.client ? '•••' : r.client,
      r.category,
      r.tags.join('|'),
      r.app,
      r.billable ? 'true' : 'false',
      mask ? (r.rate !== null ? '•••' : '') : formatCsvNumber(r.rate, decimalComma),
      r.currency ?? '',
      mask ? (r.earnings !== null ? '•••' : '') : formatCsvNumber(r.earnings, decimalComma),
      r.note,
    ];
    lines.push(fields.map((f) => escapeCsvField(f, separator)).join(separator));
  }

  return UTF8_BOM + lines.join('\r\n') + '\r\n';
}
