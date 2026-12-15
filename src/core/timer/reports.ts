// spec: FEATURES §11.4, LOCALIZATION §4 (Timer reports, filtering, rounding, per-currency totals, JSON export)
import type { CurrencyCode } from './currencies';
import type { AdobeAppId, Rate, RoundingMinutes, TimerDb, TimerProject } from './model';

export type DateRangePreset =
  | 'today'
  | 'this-week'
  | 'last-week'
  | 'this-month'
  | 'last-month'
  | 'custom'
  | 'all';

export type ReportGroupBy = 'day' | 'project' | 'client' | 'category' | 'app';

export interface TimerReportFilter {
  preset?: DateRangePreset;
  fromIso?: string;
  toIso?: string;
  clientIds?: readonly string[];
  projectKeys?: readonly string[];
  categoryIds?: readonly string[];
  tagIds?: readonly string[];
  billable?: 'all' | 'billable' | 'non-billable';
}

export interface TimerReportRow {
  sessionId: string;
  date: string; // YYYY-MM-DD (UTC)
  start: string; // ISO
  end: string; // ISO
  durationMin: number;
  projectKey: string;
  project: string;
  client: string;
  category: string;
  tags: string[];
  app: AdobeAppId;
  billable: boolean;
  rate: number | null;
  ratePer: Rate['per'] | null;
  currency: CurrencyCode | null;
  earnings: number | null;
  note: string;
}

export interface TimerReportGroupSummary {
  key: string;
  label: string;
  durationMin: number;
  billableMin: number;
  sessionCount: number;
  earningsByCurrency: Partial<Record<CurrencyCode, number>>;
}

export interface TimerReportTotals {
  durationMin: number;
  billableMin: number;
  sessionCount: number;
  earningsByCurrency: Partial<Record<CurrencyCode, number>>;
}

export interface TimerReport {
  format: 'texther.timer-report';
  version: 1;
  filters: TimerReportFilter;
  groupBy: ReportGroupBy;
  rows: TimerReportRow[];
  groups: TimerReportGroupSummary[];
  totals: TimerReportTotals;
}

const HOURS_PER_WORKDAY = 8;

export function roundDurationMinutes(rawMin: number, roundingMin: RoundingMinutes): number {
  if (rawMin <= 0) return 0;
  if (roundingMin === 0) return Math.round(rawMin * 100) / 100;
  return Math.ceil(rawMin / roundingMin) * roundingMin;
}

export function resolveDateRangePreset(
  preset: DateRangePreset,
  nowMs: number,
  weekStart: 'mon' | 'sun',
): { fromMs: number; toMs: number } | null {
  if (preset === 'all' || preset === 'custom') return null;
  const d = new Date(nowMs);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const day = d.getUTCDate();
  const startOfToday = Date.UTC(y, m, day, 0, 0, 0, 0);
  const endOfToday = Date.UTC(y, m, day, 23, 59, 59, 999);

  if (preset === 'today') {
    return { fromMs: startOfToday, toMs: endOfToday };
  }
  if (preset === 'this-week' || preset === 'last-week') {
    const dow = d.getUTCDay(); // 0=Sun..6=Sat
    const offset = weekStart === 'mon' ? (dow === 0 ? 6 : dow - 1) : dow;
    const thisWeekStart = startOfToday - offset * 86_400_000;
    if (preset === 'this-week') {
      return { fromMs: thisWeekStart, toMs: thisWeekStart + 7 * 86_400_000 - 1 };
    }
    return { fromMs: thisWeekStart - 7 * 86_400_000, toMs: thisWeekStart - 1 };
  }
  if (preset === 'this-month') {
    const fromMs = Date.UTC(y, m, 1, 0, 0, 0, 0);
    const toMs = Date.UTC(y, m + 1, 0, 23, 59, 59, 999);
    return { fromMs, toMs };
  }
  if (preset === 'last-month') {
    const fromMs = Date.UTC(y, m - 1, 1, 0, 0, 0, 0);
    const toMs = Date.UTC(y, m, 0, 23, 59, 59, 999);
    return { fromMs, toMs };
  }
  return null;
}

function resolveEffectiveRate(db: TimerDb, project: TimerProject | undefined): Rate | null {
  if (!project) return null;
  if (project.rate) return project.rate;
  if (project.clientId) {
    const client = db.clients.find((c) => c.id === project.clientId);
    if (client?.defaultRate) return client.defaultRate;
  }
  return null;
}

function computeEarnings(durationMin: number, rate: Rate | null, billable: boolean): number | null {
  if (!billable || !rate) return null;
  if (rate.per === 'hour') {
    return Math.round(((durationMin / 60) * rate.amount) * 100) / 100;
  }
  if (rate.per === 'day') {
    return Math.round(((durationMin / (60 * HOURS_PER_WORKDAY)) * rate.amount) * 100) / 100;
  }
  return Math.round(rate.amount * 100) / 100;
}

export function buildTimerReport(
  db: TimerDb,
  filter: TimerReportFilter = {},
  opts: { groupBy?: ReportGroupBy; nowMs?: number } = {},
): TimerReport {
  const groupBy = opts.groupBy ?? 'project';
  const nowMs = opts.nowMs ?? 0;

  let fromMs: number | null = null;
  let toMs: number | null = null;
  if (filter.preset && filter.preset !== 'custom' && filter.preset !== 'all') {
    const resolved = resolveDateRangePreset(filter.preset, nowMs, db.settings.weekStart);
    if (resolved) {
      fromMs = resolved.fromMs;
      toMs = resolved.toMs;
    }
  } else {
    if (filter.fromIso) fromMs = Date.parse(filter.fromIso);
    if (filter.toIso) toMs = Date.parse(filter.toIso);
  }

  const projectMap = new Map(db.projects.map((p) => [p.key, p]));
  const clientMap = new Map(db.clients.map((c) => [c.id, c]));
  const categoryMap = new Map(db.categories.map((c) => [c.id, c]));
  const tagMap = new Map(db.tags.map((t) => [t.id, t]));

  const clientFilter = filter.clientIds && filter.clientIds.length > 0 ? new Set(filter.clientIds) : null;
  const projectFilter = filter.projectKeys && filter.projectKeys.length > 0 ? new Set(filter.projectKeys) : null;
  const categoryFilter = filter.categoryIds && filter.categoryIds.length > 0 ? new Set(filter.categoryIds) : null;
  const tagFilter = filter.tagIds && filter.tagIds.length > 0 ? new Set(filter.tagIds) : null;

  const fixedPaidProjects = new Set<string>();
  const rows: TimerReportRow[] = [];

  const sortedSessions = [...db.sessions].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));

  for (const s of sortedSessions) {
    const startMs = Date.parse(s.start);
    const endMs = Date.parse(s.end);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) continue;
    if (fromMs !== null && startMs < fromMs) continue;
    if (toMs !== null && startMs > toMs) continue;
    if (filter.billable === 'billable' && !s.billable) continue;
    if (filter.billable === 'non-billable' && s.billable) continue;

    const proj = projectMap.get(s.projectKey);
    if (projectFilter && !projectFilter.has(s.projectKey)) continue;
    if (clientFilter && (!proj?.clientId || !clientFilter.has(proj.clientId))) continue;
    if (categoryFilter && (!proj?.categoryId || !categoryFilter.has(proj.categoryId))) continue;
    if (tagFilter && (!proj || !proj.tagIds.some((tid) => tagFilter.has(tid)))) continue;

    const rawMin = (endMs - startMs) / 60_000;
    const durationMin = roundDurationMinutes(rawMin, db.settings.roundingMin);
    const rate = resolveEffectiveRate(db, proj);

    let earnings: number | null = null;
    if (rate && rate.per === 'fixed') {
      if (s.billable && !fixedPaidProjects.has(s.projectKey)) {
        fixedPaidProjects.add(s.projectKey);
        earnings = computeEarnings(durationMin, rate, true);
      } else if (s.billable) {
        earnings = 0;
      }
    } else {
      earnings = computeEarnings(durationMin, rate, s.billable);
    }

    const clientName = proj?.clientId ? (clientMap.get(proj.clientId)?.name ?? '') : '';
    const categoryName = proj?.categoryId ? (categoryMap.get(proj.categoryId)?.name ?? '') : '';
    const tagNames = proj ? proj.tagIds.map((tid) => tagMap.get(tid)?.name ?? tid) : [];

    rows.push({
      sessionId: s.id,
      date: s.start.slice(0, 10),
      start: s.start,
      end: s.end,
      durationMin,
      projectKey: s.projectKey,
      project: proj?.name ?? s.projectKey,
      client: clientName,
      category: categoryName,
      tags: tagNames,
      app: s.app,
      billable: s.billable,
      rate: rate ? rate.amount : null,
      ratePer: rate ? rate.per : null,
      currency: rate ? rate.currency : null,
      earnings,
      note: s.note ?? '',
    });
  }

  const groupMap = new Map<string, TimerReportGroupSummary>();
  const totals: TimerReportTotals = {
    durationMin: 0,
    billableMin: 0,
    sessionCount: rows.length,
    earningsByCurrency: {},
  };

  for (const r of rows) {
    totals.durationMin = Math.round((totals.durationMin + r.durationMin) * 100) / 100;
    if (r.billable) {
      totals.billableMin = Math.round((totals.billableMin + r.durationMin) * 100) / 100;
    }
    if (r.earnings !== null && r.currency) {
      const prev = totals.earningsByCurrency[r.currency] ?? 0;
      totals.earningsByCurrency[r.currency] = Math.round((prev + r.earnings) * 100) / 100;
    }

    let gKey: string;
    let gLabel: string;
    switch (groupBy) {
      case 'day':
        gKey = r.date;
        gLabel = r.date;
        break;
      case 'project':
        gKey = r.projectKey;
        gLabel = r.project;
        break;
      case 'client':
        gKey = r.client || '(none)';
        gLabel = r.client || '(No client)';
        break;
      case 'category':
        gKey = r.category || '(none)';
        gLabel = r.category || '(No category)';
        break;
      case 'app':
        gKey = r.app;
        gLabel = r.app;
        break;
    }

    let grp = groupMap.get(gKey);
    if (!grp) {
      grp = {
        key: gKey,
        label: gLabel,
        durationMin: 0,
        billableMin: 0,
        sessionCount: 0,
        earningsByCurrency: {},
      };
      groupMap.set(gKey, grp);
    }
    grp.durationMin = Math.round((grp.durationMin + r.durationMin) * 100) / 100;
    if (r.billable) {
      grp.billableMin = Math.round((grp.billableMin + r.durationMin) * 100) / 100;
    }
    grp.sessionCount += 1;
    if (r.earnings !== null && r.currency) {
      const prev = grp.earningsByCurrency[r.currency] ?? 0;
      grp.earningsByCurrency[r.currency] = Math.round((prev + r.earnings) * 100) / 100;
    }
  }

  return {
    format: 'texther.timer-report',
    version: 1,
    filters: { ...filter },
    groupBy,
    rows,
    groups: [...groupMap.values()],
    totals,
  };
}

export function serializeTimerReportJson(report: TimerReport): string {
  return JSON.stringify(
    {
      format: report.format,
      version: report.version,
      filters: report.filters,
      rows: report.rows,
      totals: report.totals,
    },
    null,
    2,
  );
}
