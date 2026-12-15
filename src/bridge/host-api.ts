// spec: ARCHITECTURE §3.4 (normative HostApi contract)
import {
  type AudioEdl,
  type CaptionItem,
  type ClipRef,
  type ComponentInfo,
  type ComponentRef,
  type EffectDescriptor,
  type HostCapabilities,
  type MarkerInfo,
  type MarkerWrite,
  type MogrtParam,
  type MogrtValue,
  type ParamRef,
  type ParamState,
  type ParamWriteOp,
  type ProjectInfo,
  type ProjectItemInfo,
  type ProjectItemRef,
  type SequenceSnapshot,
  type SequenceSummary,
  type SnapshotOptions,
  type TimeRange,
  type TimeRemapKey,
  type TimeRemapState,
} from './host-types';

export interface HostApi {
  'app.caps'(): Promise<HostCapabilities>;
  'app.info'(): Promise<{ version: string; build: string; os: 'win' | 'mac'; locale: string; pid?: number }>;

  'project.info'(): Promise<ProjectInfo | null>;
  'project.importFiles'(p: {
    paths: string[];
    binPath?: string;
    asNumberedStills?: boolean;
  }): Promise<ProjectItemRef[]>;
  'project.ensureBin'(p: { path: string }): Promise<ProjectItemRef>;
  'project.findItems'(p: { mediaPath?: string; name?: string }): Promise<ProjectItemInfo[]>;
  'project.listSequences'(): Promise<SequenceSummary[]>;
  'project.itemUsage'(p: {
    nodeIds: string[];
  }): Promise<Record<string, { sequenceId: string; count: number }[]>>;
  'project.save'(): Promise<void>;

  'sequence.active'(): Promise<SequenceSummary | null>;
  'sequence.snapshot'(p: SnapshotOptions): Promise<SequenceSnapshot>;
  'sequence.clone'(p: { sequenceId: string; nameSuffix: string }): Promise<SequenceSummary>;
  'sequence.open'(p: { sequenceId: string }): Promise<void>;
  'sequence.playhead.get'(): Promise<string>;
  'sequence.playhead.set'(p: { ticks: string }): Promise<void>;
  'sequence.inOut.get'(): Promise<{ in: string; out: string; isSet: boolean }>;
  'sequence.exportFramePng'(p: {
    ticks: string;
    path: string;
  }): Promise<{ path: string; width: number; height: number }>;
  'sequence.addTracks'(p: { video: number; audio: number }): Promise<void>;
  'sequence.selection'(): Promise<ClipRef[]>;
  'sequence.setSelection'(p: { clips: ClipRef[] }): Promise<void>;

  'track.setMute'(p: { trackType: 'video' | 'audio'; trackIndex: number; muted: boolean }): Promise<void>;
  'track.lockState'(): Promise<{ video: boolean[]; audio: boolean[] }>;
  'clip.place'(p: {
    sequenceId?: string;
    itemNodeId: string;
    trackType: 'video' | 'audio';
    trackIndex: number;
    startTicks: string;
    mode: 'overwrite' | 'insert';
    durationTicks?: string;
  }): Promise<ClipRef>;
  'clip.razor'(p: {
    cuts: { trackType: 'video' | 'audio'; trackIndex: number; ticks: string[] }[];
  }): Promise<{ applied: number }>;
  'clip.removeRanges'(p: {
    sequenceId: string;
    ranges: { startTicks: string; endTicks: string }[];
    tracks: 'all' | { video: number[]; audio: number[] };
    ripple: boolean;
  }): Promise<{ removed: number }>;
  'clip.setDisabled'(p: { clips: ClipRef[]; disabled: boolean }): Promise<void>;
  'clip.setProps'(p: {
    clip: ClipRef;
    name?: string;
    startTicks?: string;
    endTicks?: string;
    inTicks?: string;
    outTicks?: string;
  }): Promise<void>;
  'clip.remove'(p: { clips: ClipRef[]; ripple: boolean }): Promise<void>;

  'clip.components'(p: { clip: ClipRef; withValues: boolean }): Promise<ComponentInfo[]>;
  'effect.list'(p: {
    kind: 'video' | 'audio' | 'videoTransition' | 'audioTransition';
  }): Promise<EffectDescriptor[]>;
  'effect.add'(p: { clips: ClipRef[]; effect: EffectDescriptor }): Promise<ComponentRef[]>;
  'transition.add'(p: {
    clip: ClipRef;
    transition: EffectDescriptor;
    at: 'start' | 'end' | 'both';
    durationTicks: string;
  }): Promise<void>;
  'param.read'(p: { params: ParamRef[] }): Promise<ParamState[]>;
  'param.write'(p: { ops: ParamWriteOp[] }): Promise<{ applied: number }>;
  'param.clearKeys'(p: { params: ParamRef[]; rangeTicks?: [string, string] }): Promise<void>;

  'marker.list'(p: { sequenceId: string }): Promise<MarkerInfo[]>;
  'marker.upsert'(p: { sequenceId: string; markers: MarkerWrite[] }): Promise<MarkerInfo[]>;
  'marker.remove'(p: { sequenceId: string; guids: string[] }): Promise<void>;

  'captions.createTrackFromSrt'(p: {
    srtPath: string;
    startTicks: string;
    format: 'subtitle';
  }): Promise<{ trackIndex: number }>;
  'captions.read'(p: { sequenceId: string; trackIndex?: number }): Promise<CaptionItem[] | null>;
  'mogrt.import'(p: {
    path: string;
    startTicks: string;
    videoTrack: number;
    audioTrack: number;
    durationTicks?: string;
  }): Promise<ClipRef>;
  'mogrt.params'(p: { clip: ClipRef }): Promise<MogrtParam[]>;
  'mogrt.setParams'(p: {
    clip: ClipRef;
    values: { name: string; value: MogrtValue; atTicks?: string }[];
  }): Promise<void>;

  'audio.edl'(p: {
    sequenceId: string;
    range: TimeRange;
    tracks: number[] | 'unmuted';
  }): Promise<AudioEdl>;
  'audio.exportMix'(p: {
    range: TimeRange;
    presetPath: string;
    outPath: string;
    tracks: number[];
  }): Promise<{ path: string }>;

  'timeRemap.read'(p: { clip: ClipRef }): Promise<TimeRemapState | null>;
  'timeRemap.write'(p: {
    clip: ClipRef;
    keys: TimeRemapKey[];
    replaceRange?: [string, string];
  }): Promise<void>;

  'native.status'(): Promise<{ extendScriptLib: boolean; importer: boolean }>;
}

export type HostMethod = keyof HostApi;

export const HOST_METHODS: readonly HostMethod[] = [
  'app.caps',
  'app.info',
  'project.info',
  'project.importFiles',
  'project.ensureBin',
  'project.findItems',
  'project.listSequences',
  'project.itemUsage',
  'project.save',
  'sequence.active',
  'sequence.snapshot',
  'sequence.clone',
  'sequence.open',
  'sequence.playhead.get',
  'sequence.playhead.set',
  'sequence.inOut.get',
  'sequence.exportFramePng',
  'sequence.addTracks',
  'sequence.selection',
  'sequence.setSelection',
  'track.setMute',
  'track.lockState',
  'clip.place',
  'clip.razor',
  'clip.removeRanges',
  'clip.setDisabled',
  'clip.setProps',
  'clip.remove',
  'clip.components',
  'effect.list',
  'effect.add',
  'transition.add',
  'param.read',
  'param.write',
  'param.clearKeys',
  'marker.list',
  'marker.upsert',
  'marker.remove',
  'captions.createTrackFromSrt',
  'captions.read',
  'mogrt.import',
  'mogrt.params',
  'mogrt.setParams',
  'audio.edl',
  'audio.exportMix',
  'timeRemap.read',
  'timeRemap.write',
  'native.status',
] as const;

export interface HostClient {
  call<M extends HostMethod>(m: M, ...p: Parameters<HostApi[M]>): ReturnType<HostApi[M]>;
}
