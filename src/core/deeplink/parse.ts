// spec: ARCHITECTURE §7.6 (Deep link URL parser)
import { ALL_TOOL_IDS, type ToolId } from '../model/ids';
import { err, ok, type Result } from '../util/result';
import type { DeepLinkRoute, TimerDeepLinkAction } from './routes';

export interface DeepLinkParseError {
  code: 'INVALID_SCHEME' | 'MALFORMED_URL' | 'UNKNOWN_ROUTE' | 'MISSING_PARAM' | 'INVALID_PARAM';
  message: string;
}

const VALID_TOOL_IDS = new Set<string>(ALL_TOOL_IDS);
const VALID_TIMER_ACTIONS = new Set<string>(['start', 'stop', 'toggle']);
const VALID_ANIM_DIRS = new Set<string>(['in', 'out', 'both']);

function safeDecode(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function parseQueryString(qs: string): Result<Record<string, string>, DeepLinkParseError> {
  const out: Record<string, string> = {};
  if (!qs) return ok(out);
  for (const pair of qs.split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const rawKey = eq === -1 ? pair : pair.slice(0, eq);
    const rawVal = eq === -1 ? '' : pair.slice(eq + 1);
    const key = safeDecode(rawKey.replace(/\+/g, ' '));
    const val = safeDecode(rawVal.replace(/\+/g, ' '));
    if (key === null || val === null) {
      return err({ code: 'MALFORMED_URL', message: `Invalid percent-encoding in query: "${pair}"` });
    }
    if (key.length > 0) {
      out[key] = val;
    }
  }
  return ok(out);
}

export function parseDeepLink(rawUrl: string): Result<DeepLinkRoute, DeepLinkParseError> {
  if (typeof rawUrl !== 'string') {
    return err({ code: 'MALFORMED_URL', message: 'Deep link must be a string' });
  }
  const trimmed = rawUrl.trim();
  const schemeMatch = trimmed.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/(.*)$/);
  if (!schemeMatch) {
    return err({ code: 'INVALID_SCHEME', message: `Expected texther:// URI, got "${rawUrl}"` });
  }
  const scheme = schemeMatch[1]!.toLowerCase();
  if (scheme !== 'texther') {
    return err({ code: 'INVALID_SCHEME', message: `Unsupported scheme "${scheme}"` });
  }

  // Strip optional fragment
  const restNoHash = (schemeMatch[2] ?? '').split('#')[0] ?? '';
  const qIdx = restNoHash.indexOf('?');
  const pathPart = qIdx === -1 ? restNoHash : restNoHash.slice(0, qIdx);
  const queryPart = qIdx === -1 ? '' : restNoHash.slice(qIdx + 1);

  const queryRes = parseQueryString(queryPart);
  if (!queryRes.ok) return queryRes;
  const query = queryRes.value;

  const cleanedPath = pathPart.replace(/^\/+|\/+$/g, '');
  if (!cleanedPath) {
    return err({ code: 'UNKNOWN_ROUTE', message: 'Empty deep link route' });
  }

  const slashIdx = cleanedPath.indexOf('/');
  const head = (slashIdx === -1 ? cleanedPath : cleanedPath.slice(0, slashIdx)).toLowerCase();
  const tailRaw = slashIdx === -1 ? '' : cleanedPath.slice(slashIdx + 1);
  const tail = safeDecode(tailRaw);
  if (tail === null) {
    return err({ code: 'MALFORMED_URL', message: `Invalid percent-encoding in path: "${tailRaw}"` });
  }

  const confirm = query['confirm'] === '1' || query['confirm'] === 'true';

  switch (head) {
    case 'cmd': {
      if (!tail.trim()) {
        return err({ code: 'MISSING_PARAM', message: 'Missing commandId in texther://cmd/<commandId>' });
      }
      const args: Record<string, string> = {};
      for (const [k, v] of Object.entries(query)) {
        if (k !== 'confirm') args[k] = v;
      }
      return ok({ route: 'cmd', commandId: tail, args, confirm });
    }

    case 'macro': {
      if (!tail.trim()) {
        return err({ code: 'MISSING_PARAM', message: 'Missing macroId in texther://macro/<macroId>' });
      }
      return ok({ route: 'macro', macroId: tail, confirm });
    }

    case 'animation': {
      if (!tail.trim()) {
        return err({ code: 'MISSING_PARAM', message: 'Missing animationId in texther://animation/<id>' });
      }
      let dir: 'in' | 'out' | 'both' | undefined;
      if (query['dir'] !== undefined) {
        if (!VALID_ANIM_DIRS.has(query['dir'])) {
          return err({ code: 'INVALID_PARAM', message: `Invalid dir "${query['dir']}" (expected in|out|both)` });
        }
        dir = query['dir'] as 'in' | 'out' | 'both';
      }
      let frames: number | undefined;
      if (query['frames'] !== undefined) {
        const n = Number(query['frames']);
        if (!Number.isInteger(n) || n < 1 || n > 600) {
          return err({ code: 'INVALID_PARAM', message: `Invalid frames "${query['frames']}"` });
        }
        frames = n;
      }
      let intensity: number | undefined;
      if (query['intensity'] !== undefined) {
        const n = Number(query['intensity']);
        if (!Number.isFinite(n) || n <= 0 || n > 5) {
          return err({ code: 'INVALID_PARAM', message: `Invalid intensity "${query['intensity']}"` });
        }
        intensity = n;
      }
      return ok({
        route: 'animation',
        animationId: tail,
        ...(dir !== undefined ? { dir } : {}),
        ...(frames !== undefined ? { frames } : {}),
        ...(intensity !== undefined ? { intensity } : {}),
        ...(query['ease'] !== undefined ? { ease: query['ease'] } : {}),
      });
    }

    case 'library': {
      if (!tail.trim()) {
        return err({ code: 'MISSING_PARAM', message: 'Missing itemId in texther://library/<itemId>' });
      }
      let at: 'playhead' | undefined;
      if (query['at'] !== undefined) {
        if (query['at'] !== 'playhead') {
          return err({ code: 'INVALID_PARAM', message: `Invalid at "${query['at']}"` });
        }
        at = 'playhead';
      }
      let track: number | undefined;
      if (query['track'] !== undefined) {
        const n = Number(query['track']);
        if (!Number.isInteger(n) || n < 0) {
          return err({ code: 'INVALID_PARAM', message: `Invalid track "${query['track']}"` });
        }
        track = n;
      }
      return ok({
        route: 'library',
        itemId: tail,
        ...(at !== undefined ? { at } : {}),
        ...(track !== undefined ? { track } : {}),
      });
    }

    case 'tool': {
      if (!tail.trim()) {
        return err({ code: 'MISSING_PARAM', message: 'Missing toolId in texther://tool/<toolId>' });
      }
      if (!VALID_TOOL_IDS.has(tail)) {
        return err({ code: 'INVALID_PARAM', message: `Unknown toolId "${tail}"` });
      }
      return ok({ route: 'tool', toolId: tail as ToolId });
    }

    case 'searchbar': {
      if (tail.trim()) {
        return err({ code: 'UNKNOWN_ROUTE', message: `Unexpected subpath on searchbar: "${tail}"` });
      }
      return ok({
        route: 'searchbar',
        ...(query['q'] !== undefined ? { query: query['q'] } : {}),
      });
    }

    case 'paste-image': {
      if (tail.trim()) {
        return err({ code: 'UNKNOWN_ROUTE', message: `Unexpected subpath on paste-image: "${tail}"` });
      }
      return ok({ route: 'paste-image' });
    }

    case 'timer': {
      const action = tail.toLowerCase();
      if (!VALID_TIMER_ACTIONS.has(action)) {
        return err({
          code: 'INVALID_PARAM',
          message: `Invalid timer action "${tail}" (expected start|stop|toggle)`,
        });
      }
      return ok({ route: 'timer', action: action as TimerDeepLinkAction });
    }

    default:
      return err({ code: 'UNKNOWN_ROUTE', message: `Unknown Texther link route "${head}"` });
  }
}
