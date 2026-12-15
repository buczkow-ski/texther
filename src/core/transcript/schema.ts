// spec: FEATURES §2.2, §2.4
export type ModelId = 'fast' | 'precise';

export type CaptionCaseMode = 'as-is' | 'upper' | 'lower' | 'sentence';

export interface TranscriptEngine {
  name: 'whisper.cpp';
  version: string;
  model: ModelId;
  vad: 'silero-v5.1.2' | null;
  backend: 'cpu' | 'vulkan' | 'metal';
  device?: string;
}

export interface TranscriptSequenceSource {
  kind: 'sequence';
  sequenceId: string;
  sequenceName: string;
  projectKey: string;
  range: { startSec: number; endSec: number };
  tracks: number[];
  frameRate: { fps: number; dropFrame: boolean };
}

export interface TranscriptFileSource {
  kind: 'file';
  path: string;
}

export type TranscriptSource = TranscriptSequenceSource | TranscriptFileSource;

export interface TranscriptWord {
  i: number;
  text: string;
  start: number;
  end: number;
  p: number;
  seg: number;
  lead?: string;
  trail?: string;
  replaced?: string;
}

export interface TranscriptSegment {
  i: number;
  start: number;
  end: number;
  text: string;
  firstWord: number;
  lastWord: number;
  noSpeechProb?: number;
}

export interface CaptionSegment {
  i: number;
  start: number;
  end: number;
  lines: string[];
  firstWord: number;
  lastWord: number;
}

export interface TranscriptJson {
  format: 'texther.transcript';
  version: 1;
  createdAt: string;
  engine: TranscriptEngine;
  language: string;
  languageProbability?: number;
  task: 'transcribe' | 'translate';
  source: TranscriptSource;
  durationSec: number;
  words: TranscriptWord[];
  segments: TranscriptSegment[];
  captions?: CaptionSegment[];
}

export interface CaptionFormat {
  maxCharsPerLine: number;
  maxLines: 1 | 2;
  maxWordsPerCaption: number;
  minDurationSec: number;
  maxDurationSec: number;
  gapSplitMs: number;
  caseMode: CaptionCaseMode;
  removeTrailingPunctuation: boolean;
  cutAware: boolean;
  language?: string;
}

export const DEFAULT_CAPTION_FORMAT: Readonly<CaptionFormat> = {
  maxCharsPerLine: 42,
  maxLines: 2,
  maxWordsPerCaption: 0,
  minDurationSec: 0.8,
  maxDurationSec: 6,
  gapSplitMs: 700,
  caseMode: 'as-is',
  removeTrailingPunctuation: false,
  cutAware: true,
};

export interface CaptionFormatPreset {
  id: string;
  name: string;
  format: CaptionFormat;
}

export const CAPTION_FORMAT_PRESETS: readonly CaptionFormatPreset[] = [
  {
    id: 'horizontal-16-9',
    name: 'Horizontal 16:9',
    format: { ...DEFAULT_CAPTION_FORMAT, maxCharsPerLine: 42, maxLines: 2 },
  },
  {
    id: 'vertical-9-16',
    name: 'Vertical 9:16',
    format: { ...DEFAULT_CAPTION_FORMAT, maxCharsPerLine: 20, maxLines: 2 },
  },
  {
    id: 'one-word',
    name: 'One word',
    format: {
      ...DEFAULT_CAPTION_FORMAT,
      maxCharsPerLine: 20,
      maxLines: 1,
      maxWordsPerCaption: 1,
      minDurationSec: 0.2,
    },
  },
  {
    id: 'broadcast',
    name: 'Subtitles broadcast',
    format: {
      ...DEFAULT_CAPTION_FORMAT,
      maxCharsPerLine: 37,
      maxLines: 2,
      minDurationSec: 1.0,
    },
  },
];
