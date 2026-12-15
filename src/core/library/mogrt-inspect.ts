// spec: FEATURES §3.4, §5.1, LOCALIZATION §3.3
import JSZip from 'jszip';
import { err, ok, type Result } from '../util/result';
import type { LibraryItemEditable } from './catalog';

export const REQUIRED_CAPTION_MOGRT_CONTROLS = ['TX Text', 'TX Active Word'] as const;

export const OPTIONAL_CAPTION_MOGRT_CONTROLS = [
  'TX Word Count',
  'TX Progress',
  'TX Text Color',
  'TX Active Color',
  'TX Accent Color',
  'TX Font Size',
  'TX Position',
  'TX Speed',
] as const;

export type MogrtControlKind = 'text' | 'slider' | 'color' | 'point' | 'font' | 'checkbox' | 'dropdown' | 'unknown';

export interface MogrtControlInfo {
  name: string;
  kind: MogrtControlKind;
  rawType?: number | string;
}

export interface MogrtInspection {
  name: string;
  controls: MogrtControlInfo[];
  compatibleCaptionTemplate: boolean;
  missingRequired: string[];
  optionalPresent: string[];
  editable: LibraryItemEditable;
  glyphsVerified: boolean;
  hasThumbnail: boolean;
  thumbnailBytes?: Uint8Array;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function extractLocalizedString(v: unknown): string {
  if (typeof v === 'string') return v;
  if (isRecord(v)) {
    if (typeof v['strDB'] === 'string') return v['strDB'];
    if (typeof v['en_US'] === 'string') return v['en_US'];
    if (typeof v['pl_PL'] === 'string') return v['pl_PL'];
    for (const val of Object.values(v)) {
      if (typeof val === 'string' && val.trim().length > 0) return val;
    }
  }
  return '';
}

function mapRawTypeToKind(rawType: unknown, name: string): MogrtControlKind {
  if (typeof rawType === 'string') {
    const low = rawType.toLowerCase();
    if (low.includes('text') || low.includes('source')) return 'text';
    if (low.includes('color')) return 'color';
    if (low.includes('font')) return 'font';
    if (low.includes('point')) return 'point';
    if (low.includes('slider') || low.includes('number') || low.includes('scalar')) return 'slider';
    if (low.includes('bool') || low.includes('check')) return 'checkbox';
    if (low.includes('drop') || low.includes('menu') || low.includes('enum')) return 'dropdown';
  }
  // Adobe MOGRT numeric control types: 1=checkbox, 2=slider, 3=angle, 4=color, 5=point, 6=text, 7=dropdown
  if (typeof rawType === 'number') {
    switch (rawType) {
      case 1:
        return 'checkbox';
      case 2:
      case 3:
        return 'slider';
      case 4:
        return 'color';
      case 5:
        return 'point';
      case 6:
        return 'text';
      case 7:
        return 'dropdown';
      default:
        break;
    }
  }
  const n = name.toLowerCase();
  if (n.includes('color')) return 'color';
  if (n.includes('font')) return 'font';
  if (n.includes('text')) return 'text';
  if (n.includes('position') || n.includes('point')) return 'point';
  return 'unknown';
}

function parseControlsFromDefinition(def: Record<string, unknown>): MogrtControlInfo[] {
  const rawList = Array.isArray(def['clientControls'])
    ? def['clientControls']
    : Array.isArray(def['controls'])
      ? def['controls']
      : [];

  const controls: MogrtControlInfo[] = [];
  for (const item of rawList) {
    if (!isRecord(item)) continue;
    const name =
      extractLocalizedString(item['uiName']) ||
      extractLocalizedString(item['displayName']) ||
      extractLocalizedString(item['name']);
    if (!name.trim()) continue;
    const rawType = item['type'] ?? item['controlType'];
    const kind = mapRawTypeToKind(rawType, name);
    controls.push({
      name: name.trim(),
      kind,
      ...(typeof rawType === 'number' || typeof rawType === 'string' ? { rawType } : {}),
    });
  }
  return controls;
}

export async function inspectMogrt(
  bytes: Uint8Array | ArrayBuffer,
): Promise<Result<MogrtInspection, string>> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch (e) {
    return err(`Invalid MOGRT archive: ${e instanceof Error ? e.message : String(e)}`);
  }

  const defFile = zip.file('definition.json') ?? zip.file(/\/definition\.json$/i)[0] ?? null;
  if (!defFile) {
    return err('MOGRT archive is missing definition.json');
  }

  let defRaw: unknown;
  try {
    const text = await defFile.async('string');
    defRaw = JSON.parse(text);
  } catch (e) {
    return err(`Failed to parse definition.json: ${e instanceof Error ? e.message : String(e)}`);
  }

  if (!isRecord(defRaw)) {
    return err('definition.json root must be a JSON object');
  }

  const name =
    extractLocalizedString(defRaw['capsuleName']) ||
    extractLocalizedString(defRaw['name']) ||
    'Untitled MOGRT';

  const controls = parseControlsFromDefinition(defRaw);
  const controlNamesLower = new Set(controls.map((c) => c.name.toLowerCase()));

  const missingRequired: string[] = [];
  for (const req of REQUIRED_CAPTION_MOGRT_CONTROLS) {
    if (!controlNamesLower.has(req.toLowerCase())) {
      missingRequired.push(req);
    }
  }

  const optionalPresent: string[] = [];
  for (const opt of OPTIONAL_CAPTION_MOGRT_CONTROLS) {
    if (controlNamesLower.has(opt.toLowerCase())) {
      optionalPresent.push(opt);
    }
  }

  const editable: LibraryItemEditable = {
    textParams: controls.filter((c) => c.kind === 'text').map((c) => c.name),
    colorParams: controls.filter((c) => c.kind === 'color').map((c) => c.name),
    fontParams: controls.filter((c) => c.kind === 'font').map((c) => c.name),
  };

  let glyphsVerified = false;
  if (typeof defRaw['glyphsVerified'] === 'boolean') {
    glyphsVerified = defRaw['glyphsVerified'];
  } else if (isRecord(defRaw['texther']) && typeof defRaw['texther']['glyphsVerified'] === 'boolean') {
    glyphsVerified = defRaw['texther']['glyphsVerified'];
  } else {
    const manifestFile = zip.file('manifest.json') ?? zip.file(/\/manifest\.json$/i)[0] ?? null;
    if (manifestFile) {
      try {
        const mRaw: unknown = JSON.parse(await manifestFile.async('string'));
        if (isRecord(mRaw) && typeof mRaw['glyphsVerified'] === 'boolean') {
          glyphsVerified = mRaw['glyphsVerified'];
        }
      } catch {
        // ignore malformed optional manifest.json
      }
    }
  }

  const thumbFile =
    zip.file('thumb.png') ??
    zip.file('thumbnail.png') ??
    zip.file(/\/thumb(?:nail)?\.png$/i)[0] ??
    null;

  let thumbnailBytes: Uint8Array | undefined;
  if (thumbFile) {
    thumbnailBytes = await thumbFile.async('uint8array');
  }

  return ok({
    name,
    controls,
    compatibleCaptionTemplate: missingRequired.length === 0,
    missingRequired,
    optionalPresent,
    editable,
    glyphsVerified,
    hasThumbnail: thumbnailBytes !== undefined,
    ...(thumbnailBytes !== undefined ? { thumbnailBytes } : {}),
  });
}

export async function validateCaptionMogrt(
  bytes: Uint8Array | ArrayBuffer,
): Promise<Result<MogrtInspection, string[]>> {
  const inspected = await inspectMogrt(bytes);
  if (!inspected.ok) {
    return err([inspected.error]);
  }
  if (!inspected.value.compatibleCaptionTemplate) {
    return err(
      inspected.value.missingRequired.map(
        (ctrl) => `Missing required MOGRT control "${ctrl}" (FEATURES §3.4)`,
      ),
    );
  }
  return ok(inspected.value);
}
