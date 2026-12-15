// spec: ARCHITECTURE §7.2 (ring buffer 2000 entries, content-redacted by default)
import { systemClock, type Clock } from './prng';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  ts: string;
  level: LogLevel;
  scope: string;
  message: string;
  meta?: Record<string, string | number | boolean>;
}

export type LogSink = (entry: LogEntry) => void;

const REDACTED_KEYS = new Set([
  'text',
  'transcript',
  'path',
  'filePath',
  'mediaPath',
  'clipName',
  'name',
  'token',
  'authorization',
  'prompt',
]);

export interface Logger {
  debug(scope: string, message: string, meta?: Record<string, unknown>): void;
  info(scope: string, message: string, meta?: Record<string, unknown>): void;
  warn(scope: string, message: string, meta?: Record<string, unknown>): void;
  error(scope: string, message: string, meta?: Record<string, unknown>): void;
  setVerbose(verbose: boolean): void;
  addSink(sink: LogSink): () => void;
  entries(limit?: number): LogEntry[];
  clear(): void;
}

export function createLogger(opts?: { capacity?: number; verbose?: boolean; clock?: Clock }): Logger {
  const capacity = opts?.capacity ?? 2000;
  const clock = opts?.clock ?? systemClock();
  let verbose = opts?.verbose ?? false;
  const buffer: LogEntry[] = [];
  const sinks = new Set<LogSink>();

  const sanitizeMeta = (
    raw?: Record<string, unknown>,
  ): Record<string, string | number | boolean> | undefined => {
    if (!raw) return undefined;
    const out: Record<string, string | number | boolean> = {};
    for (const [k, v] of Object.entries(raw)) {
      const lower = k.toLowerCase();
      if (lower.includes('token') || lower.includes('secret') || lower.includes('auth')) {
        out[k] = '[REDACTED]';
        continue;
      }
      if (!verbose && REDACTED_KEYS.has(k)) {
        out[k] = '[REDACTED]';
        continue;
      }
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
        out[k] = v;
      } else if (v !== undefined && v !== null) {
        out[k] = verbose ? JSON.stringify(v).slice(0, 240) : `[${typeof v}]`;
      }
    }
    return Object.keys(out).length > 0 ? out : undefined;
  };

  const push = (level: LogLevel, scope: string, message: string, meta?: Record<string, unknown>): void => {
    const cleanMeta = sanitizeMeta(meta);
    const entry: LogEntry = cleanMeta
      ? { ts: clock.iso(), level, scope, message, meta: cleanMeta }
      : { ts: clock.iso(), level, scope, message };
    buffer.push(entry);
    if (buffer.length > capacity) {
      buffer.splice(0, buffer.length - capacity);
    }
    for (const sink of sinks) {
      sink(entry);
    }
  };

  return {
    debug: (s, m, meta) => push('debug', s, m, meta),
    info: (s, m, meta) => push('info', s, m, meta),
    warn: (s, m, meta) => push('warn', s, m, meta),
    error: (s, m, meta) => push('error', s, m, meta),
    setVerbose(v: boolean): void {
      verbose = v;
    },
    addSink(sink: LogSink): () => void {
      sinks.add(sink);
      return () => sinks.delete(sink);
    },
    entries(limit?: number): LogEntry[] {
      if (limit === undefined || limit >= buffer.length) return [...buffer];
      return buffer.slice(buffer.length - limit);
    },
    clear(): void {
      buffer.length = 0;
    },
  };
}
