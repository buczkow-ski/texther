// spec: FEATURES §11, PLAN Phase 10 (54 currencies, fake-clock tracker, archive rollover, reports, CSV/JSON)
import { describe, expect, it } from 'vitest';
import { exportTimerCsv } from '../../../src/core/timer/csv';
import {
  CURRENCY_CODES,
  formatTimerCurrency,
} from '../../../src/core/timer/currencies';
import {
  archivePreviousYearSessions,
  createEmptyTimerDb,
  validateTimerDb,
  type TimerDb,
} from '../../../src/core/timer/model';
import {
  buildTimerReport,
  serializeTimerReportJson,
} from '../../../src/core/timer/reports';
import {
  createTimerTrackerState,
  markTrackerPersisted,
  setManualPause,
  tickTimerTracker,
} from '../../../src/core/timer/tracker';

describe('FEATURES §11.3 — 54 currencies + Intl formatting', () => {
  it('ships exactly 54 unique currencies and formats every currency via Intl', () => {
    expect(CURRENCY_CODES).toHaveLength(54);
    expect(new Set(CURRENCY_CODES).size).toBe(54);
    for (const code of CURRENCY_CODES) {
      const formatted = formatTimerCurrency(1234.56, code, 'en-US');
      expect(formatted.length).toBeGreaterThan(0);
    }
  });
});

describe('FEATURES §11.2 — Timer tracking state machine (fake clock)', () => {
  const settings = {
    idleTimeoutMin: 5,
    countOtherAdobeApps: true,
    mergeGapSec: 60,
  };

  it('handles activation, extension, merge gap, idle pause, other-Adobe-app attribution, and 30s persist cadence', () => {
    const t0 = Date.UTC(2026, 11, 2, 10, 0, 0);
    let st = createTimerTrackerState([], t0);

    // 1. Activate on Premiere project A
    let res = tickTimerTracker(
      st,
      { nowMs: t0, openProjectKey: 'projA', focusedApp: 'premiere', idleSec: 0 },
      settings,
    );
    expect(res.event).toBe('opened');
    expect(res.state.active?.projectKey).toBe('projA');
    st = res.state;

    // 2. Extend 6 ticks (30 s) -> triggers persistence cadence (crash loss <= 30 s)
    let persistedAt30 = false;
    for (let s = 5; s <= 30; s += 5) {
      res = tickTimerTracker(
        st,
        { nowMs: t0 + s * 1000, openProjectKey: 'projA', focusedApp: 'premiere', idleSec: 0 },
        settings,
      );
      st = res.state;
      if (res.shouldPersist) {
        persistedAt30 = true;
        st = markTrackerPersisted(st, t0 + s * 1000);
      }
    }
    expect(persistedAt30).toBe(true);
    expect(st.sessions).toHaveLength(1);

    // 3. Switch to non-Adobe app briefly (20 s < mergeGapSec 60 s) -> closes, then merges back!
    res = tickTimerTracker(
      st,
      { nowMs: t0 + 35_000, openProjectKey: 'projA', focusedApp: 'other', idleSec: 0 },
      settings,
    );
    expect(res.event).toBe('closed');
    expect(res.shouldPersist).toBe(true);
    st = markTrackerPersisted(res.state, t0 + 35_000);

    res = tickTimerTracker(
      st,
      { nowMs: t0 + 55_000, openProjectKey: 'projA', focusedApp: 'premiere', idleSec: 0 },
      settings,
    );
    expect(res.event).toBe('merged');
    expect(res.state.sessions).toHaveLength(1);
    st = res.state;

    // 4. Switch to After Effects -> attributes to projA in a separate AE session
    res = tickTimerTracker(
      st,
      { nowMs: t0 + 60_000, openProjectKey: 'projA', focusedApp: 'aftereffects', idleSec: 0 },
      settings,
    );
    expect(res.event).toBe('switched');
    expect(res.state.active?.app).toBe('aftereffects');
    expect(res.state.active?.projectKey).toBe('projA');
    expect(res.state.sessions).toHaveLength(2);
    st = res.state;

    // 5. Idle timeout (idleSec >= 300) -> closes session without counting idle time
    res = tickTimerTracker(
      st,
      { nowMs: t0 + 360_000, openProjectKey: 'projA', focusedApp: 'aftereffects', idleSec: 300 },
      settings,
    );
    expect(res.event).toBe('closed');
    expect(res.state.active).toBeNull();
    // End of AE session remained at last active tick (t0 + 60_000)
    expect(res.state.sessions[1]?.end).toBe(new Date(t0 + 60_000).toISOString());
    st = res.state;

    // 6. Manual pause blocks tracking
    st = setManualPause(st, true, t0 + 370_000).state;
    res = tickTimerTracker(
      st,
      { nowMs: t0 + 375_000, openProjectKey: 'projA', focusedApp: 'premiere', idleSec: 0 },
      settings,
    );
    expect(res.event).toBe('none');
    expect(res.state.active).toBeNull();
  });
});

describe('FEATURES §11.1 & §11.4 — Validation, year rollover archive & standard CSV/JSON reports', () => {
  it('archives prior-year sessions and builds exact CSV/JSON reports', () => {
    const db: TimerDb = {
      ...createEmptyTimerDb('en-US'),
      clients: [{ id: 'c1', name: 'Acme, Inc.', color: '#f59e0b', defaultRate: { amount: 100, currency: 'USD', per: 'hour' }, archived: false }],
      categories: [{ id: 'cat1', name: 'Editing', color: '#3b82f6' }],
      tags: [{ id: 't1', name: 'youtube' }],
      projects: [
        {
          key: 'p1',
          name: 'Episode 1',
          path: '/proj/ep1.prproj',
          clientId: 'c1',
          categoryId: 'cat1',
          tagIds: ['t1'],
          archived: false,
          createdAt: '2025-12-01T00:00:00Z',
        },
      ],
      sessions: [
        {
          id: 's-old',
          projectKey: 'p1',
          start: '2025-11-10T10:00:00.000Z',
          end: '2025-11-10T11:00:00.000Z',
          app: 'premiere',
          source: 'auto',
          billable: true,
        },
        {
          id: 's-new',
          projectKey: 'p1',
          start: '2026-12-02T09:00:00.000Z',
          end: '2026-12-02T10:30:00.000Z',
          app: 'premiere',
          source: 'auto',
          billable: true,
          note: 'Cut "intro" & color',
        },
      ],
    };

    expect(validateTimerDb(db).ok).toBe(true);

    const rolled = archivePreviousYearSessions(db, 2026);
    expect(rolled.archivedCount).toBe(1);
    expect(rolled.archivedByYear[2025]).toHaveLength(1);
    expect(rolled.db.sessions).toHaveLength(1);

    const report = buildTimerReport(rolled.db, { preset: 'all' }, { groupBy: 'project' });
    expect(report.totals.durationMin).toBe(90);
    expect(report.totals.earningsByCurrency['USD']).toBe(150);

    const csv = exportTimerCsv(report, { variant: 'standard' });
    expect(csv).toBe(
      '\uFEFFdate,start,end,durationMin,project,client,category,tags,app,billable,rate,currency,earnings,note\r\n' +
        '2026-12-02,2026-12-02T09:00:00.000Z,2026-12-02T10:30:00.000Z,90.00,Episode 1,"Acme, Inc.",Editing,youtube,premiere,true,100.00,USD,150.00,"Cut ""intro"" & color"\r\n',
    );

    const jsonParsed = JSON.parse(serializeTimerReportJson(report));
    expect(jsonParsed.format).toBe('texther.timer-report');
    expect(jsonParsed.version).toBe(1);
    expect(jsonParsed.totals.earningsByCurrency.USD).toBe(150);
  });
});
