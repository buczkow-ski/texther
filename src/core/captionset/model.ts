// spec: FEATURES §2.9, MCP_INTEGRATION §6
import {
  DEFAULT_CAPTION_FORMAT,
  type CaptionFormat,
  type TranscriptWord,
} from '../transcript/schema';
import { createId, type IdFactory } from '../util/ids';
import type { CaptionOp } from './ops';

export type CaptionTarget = 'caption-track' | 'mogrt' | 'raster';

export interface SegmentStyle {
  color?: string;
  activeColor?: string;
  backgroundColor?: string;
  highlightWordIndices?: number[];
  uppercase?: boolean;
  positionYPercent?: number;
}

export interface CaptionSetSegment {
  id: string;
  start: number;
  end: number;
  text: string;
  words?: TranscriptWord[];
  speaker?: string;
  style?: Partial<SegmentStyle>;
}

export interface RenderedSegmentSnapshot {
  start: number;
  end: number;
  text: string;
  styleHash: string;
  wordsHash: string;
}

export interface RenderState {
  target: CaptionTarget;
  trackIndex: number;
  segmentClips: Record<string, string[]>;
  srtPath?: string;
  renderedRevision: number;
  segmentSnapshots?: Record<string, RenderedSegmentSnapshot>;
}

export interface CaptionHistoryEntry {
  revision: number;
  at: string;
  by: string;
  summary: string;
  ops: CaptionOp[];
  changedSegmentIds: string[];
  beforeSegments?: CaptionSetSegment[];
}

export interface CaptionSetStyle {
  preset?: string;
  settings: Record<string, unknown>;
}

export interface CaptionSetSource {
  transcriptId?: string;
  parentCaptionSetId?: string;
}

export interface CaptionSet {
  format: 'texther.captionset';
  version: 1;
  id: string;
  name: string;
  projectKey: string;
  sequenceId: string;
  language: string;
  createdAt: string;
  updatedAt: string;
  createdBy: 'user' | `mcp:${string}`;
  source: CaptionSetSource;
  captionFormat: CaptionFormat;
  target: CaptionTarget;
  style: CaptionSetStyle;
  segments: CaptionSetSegment[];
  revision: number;
  history: CaptionHistoryEntry[];
  render: RenderState | null;
}

export const MAX_CAPTION_HISTORY = 50;

export interface CreateCaptionSetOptions {
  id?: string;
  name: string;
  projectKey: string;
  sequenceId: string;
  language: string;
  createdBy?: 'user' | `mcp:${string}`;
  createdAt?: string;
  source?: CaptionSetSource;
  captionFormat?: Partial<CaptionFormat>;
  target?: CaptionTarget;
  style?: CaptionSetStyle;
  segments?: CaptionSetSegment[];
  idFactory?: IdFactory;
}

export function createSegmentId(idFactory?: IdFactory): string {
  return idFactory ? idFactory.next('seg') : createId('seg');
}

export function createCaptionSet(opts: CreateCaptionSetOptions): CaptionSet {
  const now = opts.createdAt ?? '1970-01-01T00:00:00.000Z';
  const id = opts.id ?? (opts.idFactory ? opts.idFactory.next('cset') : createId('cset'));
  const captionFormat: CaptionFormat = {
    ...DEFAULT_CAPTION_FORMAT,
    language: opts.language,
    ...opts.captionFormat,
  };
  return {
    format: 'texther.captionset',
    version: 1,
    id,
    name: opts.name,
    projectKey: opts.projectKey,
    sequenceId: opts.sequenceId,
    language: opts.language,
    createdAt: now,
    updatedAt: now,
    createdBy: opts.createdBy ?? 'user',
    source: opts.source ? { ...opts.source } : {},
    captionFormat,
    target: opts.target ?? 'caption-track',
    style: opts.style ? { ...opts.style, settings: { ...opts.style.settings } } : { settings: {} },
    segments: opts.segments ? opts.segments.map((s) => ({ ...s })) : [],
    revision: 1,
    history: [],
    render: null,
  };
}
