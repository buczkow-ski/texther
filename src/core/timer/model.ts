// spec: FEATURES §11.1, §11.4 (Timer data model, validation, year rollover archive)
import { err, ok, type Result } from '../util/result';
import { defaultCurrencyForLocale, isCurrencyCode, type CurrencyCode } from './currencies';

export type AdobeAppId =
  | 'premiere'
  | 'aftereffects'
  | 'photoshop'
  | 'illustrator'
  | 'audition'
  | 'mediaencoder';

export type RoundingMinutes = 0 | 1 | 5 | 6 | 10 | 15 | 30;

export interface Rate {
  amount: number;
  currency: CurrencyCode;
  per: 'hour' | 'day' | 'fixed';
}

export interface TimerClient {
  id: string;
  name: string;
  color: string;
  defaultRate?: Rate;
  archived: boolean;
}

export interface TimerCategory {
  id: string;
  name: string;
  color: string;
}

export interface TimerTag {
  id: string;
  name: string;
}

export interface TimerProject {
  key: string;
  name: string;
  path: string;
  documentId?: string;
  clientId?: string;
  categoryId?: string;
  tagIds: string[];
  rate?: Rate;
  budgetHours?: number;
  archived: boolean;
  createdAt: string;
}

export interface TimerSession {
  id: string;
  projectKey: string;
  start: string;
  end: string;
  app: AdobeAppId;
  source: 'auto' | 'manual';
  billable: boolean;
  note?: string;
}

export interface TimerSettings {
  idleTimeoutMin: number;
  countOtherAdobeApps: boolean;
  mergeGapSec: number;
  roundingMin: RoundingMinutes;
  weekStart: 'mon' | 'sun';
  defaultCurrency: CurrencyCode;
}

export interface TimerDb {
  version: 1;
  clients: TimerClient[];
  categories: TimerCategory[];
  tags: TimerTag[];
  projects: TimerProject[];
  sessions: TimerSession[];
  settings: TimerSettings;
}

export interface TimerArchiveYear {
  version: 1;
  year: number;
  sessions: TimerSession[];
}

export const DEFAULT_TIMER_SETTINGS: TimerSettings = {
  idleTimeoutMin: 5,
  countOtherAdobeApps: true,
  mergeGapSec: 60,
  roundingMin: 0,
  weekStart: 'mon',
  defaultCurrency: 'USD',
};

const VALID_APPS = new Set<string>([
  'premiere',
  'aftereffects',
  'photoshop',
  'illustrator',
  'audition',
  'mediaencoder',
]);
const VALID_ROUNDING = new Set<number>([0, 1, 5, 6, 10, 15, 30]);

export function createEmptyTimerDb(locale = 'en-US'): TimerDb {
  return {
    version: 1,
    clients: [],
    categories: [],
    tags: [],
    projects: [],
    sessions: [],
    settings: {
      ...DEFAULT_TIMER_SETTINGS,
      defaultCurrency: defaultCurrencyForLocale(locale),
    },
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function validateRate(raw: unknown, path: string, errors: string[]): Rate | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) {
    errors.push(`${path} must be an object`);
    return undefined;
  }
  const amount = raw['amount'];
  const currency = raw['currency'];
  const per = raw['per'];
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) {
    errors.push(`${path}.amount must be a non-negative finite number`);
  }
  if (typeof currency !== 'string' || !isCurrencyCode(currency)) {
    errors.push(`${path}.currency is invalid: ${String(currency)}`);
  }
  if (per !== 'hour' && per !== 'day' && per !== 'fixed') {
    errors.push(`${path}.per must be hour|day|fixed`);
  }
  if (
    typeof amount === 'number' &&
    Number.isFinite(amount) &&
    amount >= 0 &&
    typeof currency === 'string' &&
    isCurrencyCode(currency) &&
    (per === 'hour' || per === 'day' || per === 'fixed')
  ) {
    return { amount, currency, per };
  }
  return undefined;
}

export function validateTimerDb(input: unknown): Result<TimerDb, string[]> {
  const errors: string[] = [];
  if (!isRecord(input)) return err(['TimerDb must be an object']);
  if (input['version'] !== 1) errors.push(`Unsupported version: ${String(input['version'])}`);
  for (const k of ['clients', 'categories', 'tags', 'projects', 'sessions'] as const) {
    if (!Array.isArray(input[k])) errors.push(`${k} must be an array`);
  }
  if (!isRecord(input['settings'])) errors.push('settings must be an object');
  if (errors.length > 0) return err(errors);

  const rawSettings = input['settings'] as Record<string, unknown>;
  const idleTimeoutMin = rawSettings['idleTimeoutMin'];
  const countOtherAdobeApps = rawSettings['countOtherAdobeApps'];
  const mergeGapSec = rawSettings['mergeGapSec'];
  const roundingMin = rawSettings['roundingMin'];
  const weekStart = rawSettings['weekStart'];
  const defaultCurrency = rawSettings['defaultCurrency'];

  if (typeof idleTimeoutMin !== 'number' || idleTimeoutMin < 1) errors.push('settings.idleTimeoutMin must be >= 1');
  if (typeof countOtherAdobeApps !== 'boolean') errors.push('settings.countOtherAdobeApps must be boolean');
  if (typeof mergeGapSec !== 'number' || mergeGapSec < 0) errors.push('settings.mergeGapSec must be >= 0');
  if (typeof roundingMin !== 'number' || !VALID_ROUNDING.has(roundingMin)) {
    errors.push('settings.roundingMin must be one of 0, 1, 5, 6, 10, 15, 30');
  }
  if (weekStart !== 'mon' && weekStart !== 'sun') errors.push('settings.weekStart must be mon|sun');
  if (typeof defaultCurrency !== 'string' || !isCurrencyCode(defaultCurrency)) {
    errors.push(`settings.defaultCurrency is invalid: ${String(defaultCurrency)}`);
  }

  const clients: TimerClient[] = [];
  for (let i = 0; i < (input['clients'] as unknown[]).length; i++) {
    const raw = (input['clients'] as unknown[])[i];
    if (!isRecord(raw) || typeof raw['id'] !== 'string' || typeof raw['name'] !== 'string' || typeof raw['color'] !== 'string' || typeof raw['archived'] !== 'boolean') {
      errors.push(`clients[${i}] is invalid`);
      continue;
    }
    const defaultRate = validateRate(raw['defaultRate'], `clients[${i}].defaultRate`, errors);
    clients.push({
      id: raw['id'],
      name: raw['name'],
      color: raw['color'],
      archived: raw['archived'],
      ...(defaultRate ? { defaultRate } : {}),
    });
  }

  const categories: TimerCategory[] = [];
  for (let i = 0; i < (input['categories'] as unknown[]).length; i++) {
    const raw = (input['categories'] as unknown[])[i];
    if (!isRecord(raw) || typeof raw['id'] !== 'string' || typeof raw['name'] !== 'string' || typeof raw['color'] !== 'string') {
      errors.push(`categories[${i}] is invalid`);
      continue;
    }
    categories.push({ id: raw['id'], name: raw['name'], color: raw['color'] });
  }

  const tags: TimerTag[] = [];
  for (let i = 0; i < (input['tags'] as unknown[]).length; i++) {
    const raw = (input['tags'] as unknown[])[i];
    if (!isRecord(raw) || typeof raw['id'] !== 'string' || typeof raw['name'] !== 'string') {
      errors.push(`tags[${i}] is invalid`);
      continue;
    }
    tags.push({ id: raw['id'], name: raw['name'] });
  }

  const projects: TimerProject[] = [];
  for (let i = 0; i < (input['projects'] as unknown[]).length; i++) {
    const raw = (input['projects'] as unknown[])[i];
    if (
      !isRecord(raw) ||
      typeof raw['key'] !== 'string' ||
      typeof raw['name'] !== 'string' ||
      typeof raw['path'] !== 'string' ||
      !Array.isArray(raw['tagIds']) ||
      typeof raw['archived'] !== 'boolean' ||
      typeof raw['createdAt'] !== 'string'
    ) {
      errors.push(`projects[${i}] is invalid`);
      continue;
    }
    const rate = validateRate(raw['rate'], `projects[${i}].rate`, errors);
    projects.push({
      key: raw['key'],
      name: raw['name'],
      path: raw['path'],
      tagIds: (raw['tagIds'] as unknown[]).filter((t): t is string => typeof t === 'string'),
      archived: raw['archived'],
      createdAt: raw['createdAt'],
      ...(typeof raw['documentId'] === 'string' ? { documentId: raw['documentId'] } : {}),
      ...(typeof raw['clientId'] === 'string' ? { clientId: raw['clientId'] } : {}),
      ...(typeof raw['categoryId'] === 'string' ? { categoryId: raw['categoryId'] } : {}),
      ...(rate ? { rate } : {}),
      ...(typeof raw['budgetHours'] === 'number' ? { budgetHours: raw['budgetHours'] } : {}),
    });
  }

  const sessions: TimerSession[] = [];
  for (let i = 0; i < (input['sessions'] as unknown[]).length; i++) {
    const raw = (input['sessions'] as unknown[])[i];
    if (
      !isRecord(raw) ||
      typeof raw['id'] !== 'string' ||
      typeof raw['projectKey'] !== 'string' ||
      typeof raw['start'] !== 'string' ||
      typeof raw['end'] !== 'string' ||
      typeof raw['app'] !== 'string' ||
      !VALID_APPS.has(raw['app']) ||
      (raw['source'] !== 'auto' && raw['source'] !== 'manual') ||
      typeof raw['billable'] !== 'boolean'
    ) {
      errors.push(`sessions[${i}] is invalid`);
      continue;
    }
    sessions.push({
      id: raw['id'],
      projectKey: raw['projectKey'],
      start: raw['start'],
      end: raw['end'],
      app: raw['app'] as AdobeAppId,
      source: raw['source'],
      billable: raw['billable'],
      ...(typeof raw['note'] === 'string' ? { note: raw['note'] } : {}),
    });
  }

  if (errors.length > 0) return err(errors);

  return ok({
    version: 1,
    clients,
    categories,
    tags,
    projects,
    sessions,
    settings: {
      idleTimeoutMin: idleTimeoutMin as number,
      countOtherAdobeApps: countOtherAdobeApps as boolean,
      mergeGapSec: mergeGapSec as number,
      roundingMin: roundingMin as RoundingMinutes,
      weekStart: weekStart as 'mon' | 'sun',
      defaultCurrency: defaultCurrency as CurrencyCode,
    },
  });
}

export interface YearRolloverResult {
  db: TimerDb;
  archivedByYear: Record<number, TimerSession[]>;
  archivedCount: number;
}

/**
 * Moves sessions strictly older than `currentYear` (by UTC start year) out of `db.sessions`
 * into per-year buckets for writing to `timer/archive/<yyyy>.json` (FEATURES §11.1, §11.4).
 */
export function archivePreviousYearSessions(
  db: TimerDb,
  currentYear: number,
): YearRolloverResult {
  const kept: TimerSession[] = [];
  const archivedByYear: Record<number, TimerSession[]> = {};
  let archivedCount = 0;

  for (const s of db.sessions) {
    const year = new Date(s.start).getUTCFullYear();
    if (Number.isFinite(year) && year < currentYear) {
      const bucket = archivedByYear[year];
      if (bucket) bucket.push(s);
      else archivedByYear[year] = [s];
      archivedCount += 1;
    } else {
      kept.push(s);
    }
  }

  return {
    db: { ...db, sessions: kept },
    archivedByYear,
    archivedCount,
  };
}
