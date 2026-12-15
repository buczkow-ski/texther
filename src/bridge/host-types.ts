// spec: ARCHITECTURE §3.3, §3.4, §9
import { type InterpType } from '../core/premiere/interp';
import { type FrameRateWire } from '../core/time/framerate';

export interface SequenceRef {
  sequenceId: string;
}

export interface ClipRef {
  sequenceId: string;
  trackType: 'video' | 'audio';
  trackIndex: number;
  clipIndex: number;
  nodeId: string;
}

export interface ComponentRef extends ClipRef {
  componentIndex: number;
  matchName: string;
}

export interface ParamRef extends ComponentRef {
  paramIndex: number;
  displayName: string;
}

export interface ProjectItemRef {
  nodeId: string;
  treePath: string;
}

export interface ProjectItemInfo extends ProjectItemRef {
  name: string;
  mediaPath: string | null;
  type: 'clip' | 'bin' | 'sequence' | 'file';
  offline: boolean;
}

export interface ProjectInfo {
  name: string;
  path: string;
  documentID: string;
  saved: boolean;
}

export interface SequenceSummary {
  sequenceId: string;
  name: string;
  durationTicks: string;
  fps: number;
  width: number;
  height: number;
  isActive: boolean;
}

export interface HostCapabilities {
  premiereVersion: string;
  qe: boolean;
  exportFramePng: boolean;
  razor: boolean;
  trackItemDisabled: boolean;
  trackIsSolo: boolean;
  captionsCreate: boolean;
  captionsRead: boolean;
  captionsRemove?: boolean;
  mogrtImport: boolean;
  timeRemap: 'keys' | 'readonly' | 'none';
  interpolationTypes: boolean;
  bezierHandles: false;
  effectMatchNames: boolean;
  externalObject: boolean;
  probedAt: string;
}

export interface MarkerInfo {
  guid: string;
  startTicks: string;
  endTicks: string;
  name: string;
  comments: string;
  colorIndex: number;
  type?: string;
}

export interface MarkerWrite {
  guid?: string;
  startTicks: string;
  endTicks?: string;
  name: string;
  comments?: string;
  colorIndex?: number;
}

export type ParamValue = number | boolean | string | number[];

export interface KeyframeWire {
  ticks: string;
  value: ParamValue;
  interp?: InterpType;
}

export interface ParamInfo {
  index: number;
  displayName: string;
  timeVarying: boolean;
  value?: ParamValue;
  keys?: KeyframeWire[];
}

export interface ComponentInfo {
  index: number;
  displayName: string;
  matchName: string;
  params: ParamInfo[];
}

export interface ParamState {
  param: ParamRef;
  timeVarying: boolean;
  value: ParamValue;
  keys: KeyframeWire[];
}

export type ParamWriteOp =
  | { op: 'setStatic'; param: ParamRef; value: ParamValue }
  | { op: 'setKeys'; param: ParamRef; keys: KeyframeWire[]; clearRange?: [string, string] }
  | { op: 'setTimeVarying'; param: ParamRef; on: boolean };

export interface ClipSnapshot {
  ref: ClipRef;
  name: string;
  startTicks: string;
  endTicks: string;
  inTicks: string;
  outTicks: string;
  speed: number;
  reversed: boolean;
  disabled: boolean;
  selected: boolean;
  mediaPath: string | null;
  projectItemNodeId: string | null;
  isSequence: boolean;
  nestedSequenceId?: string;
  isMogrt: boolean;
  isAdjustmentLayer: boolean;
  offline: boolean;
  mediaType: 'video' | 'audio' | 'image' | 'graphic' | 'sequence' | 'other';
  components?: ComponentInfo[];
}

export interface TrackSnapshot {
  index: number;
  name: string;
  muted: boolean;
  locked: boolean;
  solo?: boolean;
  clips: ClipSnapshot[];
}

export interface SequenceSnapshot {
  sequence: SequenceSummary & {
    frameRate: FrameRateWire;
    pixelAspect: number;
    audioSampleRate: number;
    zeroPointTicks: string;
    endTicks: string;
  };
  videoTracks: TrackSnapshot[];
  audioTracks: TrackSnapshot[];
  markers?: MarkerInfo[];
  playheadTicks: string;
  inOut: { in: string; out: string; isSet: boolean };
}

export interface SnapshotOptions {
  sequenceId?: string;
  components?: boolean | string[];
  markers?: boolean;
  nests?: 'none' | 'shallow' | 'deep';
}

export interface EffectDescriptor {
  kind: 'video' | 'audio' | 'videoTransition' | 'audioTransition';
  displayName: string;
  matchName: string;
  category?: string;
}

export interface CaptionItem {
  id: string;
  startTicks: string;
  endTicks: string;
  text: string;
  trackIndex: number;
}

export type MogrtValue = string | number | boolean | number[];

export interface MogrtParam {
  name: string;
  displayName: string;
  type: 'text' | 'number' | 'color' | 'boolean' | 'point' | 'dropdown' | 'unknown';
  value: MogrtValue;
}

export interface TimeRange {
  startTicks: string;
  endTicks: string;
}

export interface AudioEdlClip {
  mediaPath: string;
  srcInSec: number;
  srcOutSec: number;
  timelineStartSec: number;
  timelineEndSec: number;
  speed: number;
  gainDb: number;
  trackIndex: number;
  channel: 'mix' | 'left' | 'right';
}

export interface AudioEdl {
  sampleRate: number;
  range: TimeRange;
  clips: AudioEdlClip[];
  unsupported: { mediaPath: string; reason: string }[];
}

export interface TimeRemapKey {
  ticks: string;
  sourceSec: number;
  speed?: number;
}

export interface TimeRemapState {
  clip: ClipRef;
  enabled: boolean;
  keys: TimeRemapKey[];
}
