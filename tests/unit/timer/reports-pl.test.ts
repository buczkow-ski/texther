// spec: LOCALIZATION §4, §5, FEATURES §11.4 (PLN formatting & Excel Polish CSV golden)
import { describe, expect, it } from 'vitest';
import { exportTimerCsv } from '../../../src/core/timer/csv';
import {
  defaultCurrencyForLocale,
  formatTimerCurrency,
} from '../../../src/core/timer/currencies';
import { createEmptyTimerDb, type TimerDb } from '../../../src/core/timer/model';
import { buildTimerReport } from '../../../src/core/timer/reports';

describe('LOCALIZATION §4 & §5 — Polish Timer formatting & Excel (Polish) CSV', () => {
  it('defaults to PLN for pl-PL locale and formats PLN with decimal comma and zł', () => {
    expect(defaultCurrencyForLocale('pl-PL')).toBe('PLN');
    expect(defaultCurrencyForLocale('pl')).toBe('PLN');
    const formatted = formatTimerCurrency(1234.56, 'PLN', 'pl-PL');
    expect(formatted).toContain('1');
    expect(formatted).toContain('234,56');
    expect(formatted.toLowerCase()).toContain('zł');
  });

  it('produces byte-exact Excel (Polish) CSV with UTF-8 BOM, semicolon separator, and decimal comma', () => {
    const db: TimerDb = {
      ...createEmptyTimerDb('pl-PL'),
      clients: [
        {
          id: 'klient-1',
          name: 'Studio Żółć; Sp. z o.o.',
          color: '#f59e0b',
          defaultRate: { amount: 180.5, currency: 'PLN', per: 'hour' },
          archived: false,
        },
      ],
      categories: [{ id: 'kat-1', name: 'Montaż', color: '#10b981' }],
      tags: [{ id: 'tag-1', name: 'rolki' }],
      projects: [
        {
          key: 'proj-pl',
          name: 'Odcinek 12 — Świąteczny',
          path: 'C:\\Projekty\\Odcinek12.prproj',
          clientId: 'klient-1',
          categoryId: 'kat-1',
          tagIds: ['tag-1'],
          archived: false,
          createdAt: '2026-12-01T08:00:00.000Z',
        },
      ],
      sessions: [
        {
          id: 'ses-1',
          projectKey: 'proj-pl',
          start: '2026-12-02T08:00:00.000Z',
          end: '2026-12-02T09:15:00.000Z',
          app: 'premiere',
          source: 'auto',
          billable: true,
          note: 'Korekta „napisów”; eksport',
        },
      ],
    };

    const report = buildTimerReport(db, { preset: 'all' });
    expect(report.totals.durationMin).toBe(75);
    expect(report.totals.earningsByCurrency['PLN']).toBe(225.63);

    const csv = exportTimerCsv(report, { variant: 'excel-pl' });
    const expected =
      '\uFEFFdate;start;end;durationMin;project;client;category;tags;app;billable;rate;currency;earnings;note\r\n' +
      '2026-12-02;2026-12-02T08:00:00.000Z;2026-12-02T09:15:00.000Z;75,00;Odcinek 12 — Świąteczny;"Studio Żółć; Sp. z o.o.";Montaż;rolki;premiere;true;180,50;PLN;225,63;"Korekta „napisów”; eksport"\r\n';

    expect(csv).toBe(expected);

    // Streamer mode masks client, rate, and earnings
    const masked = exportTimerCsv(report, { variant: 'excel-pl', streamerMode: true });
    expect(masked).toContain(';•••;Montaż;');
    expect(masked).toContain(';•••;PLN;•••;');
    expect(masked).not.toContain('225,63');
  });
});
