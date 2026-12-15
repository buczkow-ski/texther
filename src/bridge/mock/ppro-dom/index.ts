// spec: ARCHITECTURE §8.1 (in-memory Premiere Pro ExtendScript + QE DOM mock)
import { TICKS_PER_SECOND } from '../../../core/time/ticks';
import { deepClone } from '../../../core/util/deep-equal';
import { MemoryFileSystem } from './fs';

export interface MockScenarioParam {
  displayName: string;
  timeVarying?: boolean;
  value: unknown;
  keys?: { ticks: string; value: unknown; interp?: number }[];
}

export interface MockScenarioComponent {
  displayName: string;
  matchName: string;
  params: MockScenarioParam[];
}

export interface MockScenarioClip {
  nodeId: string;
  name: string;
  startTicks: string;
  endTicks: string;
  inTicks?: string;
  outTicks?: string;
  speed?: number;
  reversed?: boolean;
  disabled?: boolean;
  selected?: boolean;
  mediaPath?: string | null;
  projectItemNodeId?: string | null;
  isSequence?: boolean;
  nestedSequenceId?: string;
  isMogrt?: boolean;
  isAdjustmentLayer?: boolean;
  offline?: boolean;
  mediaType?: string;
  components?: MockScenarioComponent[];
  mogrtParams?: MockScenarioParam[];
}

export interface MockScenarioTrack {
  name: string;
  muted?: boolean;
  locked?: boolean;
  solo?: boolean;
  clips: MockScenarioClip[];
}

export interface MockScenarioMarker {
  guid: string;
  startTicks: string;
  endTicks: string;
  name: string;
  comments?: string;
  colorIndex?: number;
}

export interface MockScenarioSequence {
  sequenceId: string;
  name: string;
  timebase: string;
  width: number;
  height: number;
  dropFrame?: boolean;
  audioSampleRate?: number;
  playheadTicks?: string;
  inTicks?: string;
  outTicks?: string;
  videoTracks: MockScenarioTrack[];
  audioTracks: MockScenarioTrack[];
  markers?: MockScenarioMarker[];
}

export interface MockScenarioProjectItem {
  nodeId: string;
  name: string;
  mediaPath?: string | null;
  type?: 'clip' | 'bin' | 'sequence';
  offline?: boolean;
  nestedSequenceId?: string;
  children?: MockScenarioProjectItem[];
}

export interface MockScenario {
  name: string;
  projectName: string;
  projectPath: string;
  documentID: string;
  activeSequenceId: string | null;
  items: MockScenarioProjectItem[];
  sequences: MockScenarioSequence[];
}

export interface MockPremiereDom {
  globals: Record<string, unknown>;
  fs: MemoryFileSystem;
  toJSON(): MockScenario;
}

function makeArrayCollection<T>(arr: T[], countProp: 'numItems' | 'numTracks' | 'numSequences'): Record<string, unknown> {
  return new Proxy(arr as unknown as Record<string, unknown>, {
    get(target, prop) {
      if (prop === countProp) return arr.length;
      if (prop === 'length') return arr.length;
      return Reflect.get(target, prop);
    },
  });
}

let idCounter = 1;
function nextNodeId(prefix: string): string {
  idCounter += 1;
  return `${prefix}_${idCounter}`;
}

export function createMockPremiereDom(scenarioInput: MockScenario, sharedFs?: MemoryFileSystem): MockPremiereDom {
  const fs = sharedFs ?? new MemoryFileSystem();
  const data = deepClone(scenarioInput);

  class MockTime {
    ticks = '0';
    get seconds(): number {
      return Number(this.ticks) / Number(TICKS_PER_SECOND);
    }
    set seconds(s: number) {
      this.ticks = String(Math.round(s * Number(TICKS_PER_SECOND)));
    }
  }

  function makeTime(ticks: string): MockTime {
    const t = new MockTime();
    t.ticks = String(ticks);
    return t;
  }

  interface LiveParam {
    displayName: string;
    name: string;
    _tv: boolean;
    _val: unknown;
    _keys: { ticks: string; value: unknown; interp: number }[];
    isTimeVarying(): boolean;
    setTimeVarying(on: boolean): void;
    getValue(): unknown;
    setValue(v: unknown): void;
    getKeys(): MockTime[];
    getValueAtKey(t: MockTime): unknown;
    addKey(t: MockTime): void;
    setValueAtKey(t: MockTime, v: unknown): void;
    setInterpolationTypeAtKey(t: MockTime, code: number): void;
    removeKey(t: MockTime): void;
    removeKeyRange(a: MockTime, b: MockTime): void;
  }

  function createParam(raw: MockScenarioParam): LiveParam {
    const keys = (raw.keys ?? []).map((k) => ({
      ticks: String(k.ticks),
      value: deepClone(k.value),
      interp: k.interp ?? 0,
    }));
    const param: LiveParam = {
      displayName: raw.displayName,
      name: raw.displayName,
      _tv: Boolean(raw.timeVarying || keys.length > 0),
      _val: deepClone(raw.value),
      _keys: keys,
      isTimeVarying() {
        return this._tv;
      },
      setTimeVarying(on: boolean) {
        this._tv = Boolean(on);
        if (!this._tv) this._keys = [];
      },
      getValue() {
        return deepClone(this._val);
      },
      setValue(v: unknown) {
        this._val = deepClone(v);
      },
      getKeys() {
        return this._keys.map((k) => makeTime(k.ticks));
      },
      getValueAtKey(t: MockTime) {
        const found = this._keys.find((k) => k.ticks === String(t.ticks));
        return found ? deepClone(found.value) : deepClone(this._val);
      },
      addKey(t: MockTime) {
        this._tv = true;
        const ts = String(t.ticks);
        if (!this._keys.some((k) => k.ticks === ts)) {
          this._keys.push({ ticks: ts, value: deepClone(this._val), interp: 0 });
          this._keys.sort((a, b) => (BigInt(a.ticks) < BigInt(b.ticks) ? -1 : BigInt(a.ticks) > BigInt(b.ticks) ? 1 : 0));
        }
      },
      setValueAtKey(t: MockTime, v: unknown) {
        const ts = String(t.ticks);
        const found = this._keys.find((k) => k.ticks === ts);
        if (found) found.value = deepClone(v);
        else this._keys.push({ ticks: ts, value: deepClone(v), interp: 0 });
      },
      setInterpolationTypeAtKey(t: MockTime, code: number) {
        const found = this._keys.find((k) => k.ticks === String(t.ticks));
        if (found) found.interp = code;
      },
      removeKey(t: MockTime) {
        const ts = String(t.ticks);
        this._keys = this._keys.filter((k) => k.ticks !== ts);
      },
      removeKeyRange(a: MockTime, b: MockTime) {
        const lo = BigInt(a.ticks);
        const hi = BigInt(b.ticks);
        this._keys = this._keys.filter((k) => {
          const kt = BigInt(k.ticks);
          return kt < lo || kt > hi;
        });
      },
    };
    return param;
  }

  interface LiveComponent {
    displayName: string;
    matchName: string;
    _params: LiveParam[];
    properties: Record<string, unknown>;
  }

  function createComponent(raw: MockScenarioComponent): LiveComponent {
    const params = raw.params.map(createParam);
    return {
      displayName: raw.displayName,
      matchName: raw.matchName,
      _params: params,
      properties: makeArrayCollection(params, 'numItems'),
    };
  }

  interface LiveProjectItem {
    nodeId: string;
    name: string;
    treePath: string;
    type: number;
    _mediaPath: string | null;
    _offline: boolean;
    _isSeq: boolean;
    nestedSequenceId?: string;
    _children: LiveProjectItem[];
    children: Record<string, unknown>;
    getMediaPath(): string;
    isOffline(): boolean;
    isSequence(): boolean;
    createBin(name: string): LiveProjectItem;
  }

  function buildProjectItem(raw: MockScenarioProjectItem, parentPath: string): LiveProjectItem {
    const tp = `${parentPath}/${raw.name}`.replace(/\/+/g, '/');
    const kids: LiveProjectItem[] = [];
    const item: LiveProjectItem = {
      nodeId: raw.nodeId,
      name: raw.name,
      treePath: tp,
      type: raw.type === 'bin' ? 2 : 1,
      _mediaPath: raw.mediaPath ?? null,
      _offline: Boolean(raw.offline),
      _isSeq: raw.type === 'sequence',
      ...(raw.nestedSequenceId ? { nestedSequenceId: raw.nestedSequenceId } : {}),
      _children: kids,
      children: makeArrayCollection(kids, 'numItems'),
      getMediaPath() {
        return this._mediaPath ?? '';
      },
      isOffline() {
        return this._offline;
      },
      isSequence() {
        return this._isSeq;
      },
      createBin(name: string) {
        const bin = buildProjectItem({ nodeId: nextNodeId('bin'), name, type: 'bin', children: [] }, this.treePath);
        this._children.push(bin);
        return bin;
      },
    };
    for (const c of raw.children ?? []) {
      kids.push(buildProjectItem(c, tp));
    }
    return item;
  }

  const rootItem = buildProjectItem({ nodeId: 'root', name: '', type: 'bin', children: data.items }, '');
  const projectItemIndex = new Map<string, LiveProjectItem>();
  function indexItem(it: LiveProjectItem): void {
    projectItemIndex.set(it.nodeId, it);
    for (const c of it._children) indexItem(c);
  }
  indexItem(rootItem);

  interface LiveClip {
    nodeId: string;
    name: string;
    start: MockTime;
    end: MockTime;
    inPoint: MockTime;
    outPoint: MockTime;
    disabled: boolean;
    _selected: boolean;
    _speed: number;
    _reversed: boolean;
    _isMogrt: boolean;
    _isAdj: boolean;
    mediaType: string;
    projectItem: LiveProjectItem | null;
    _components: LiveComponent[];
    components: Record<string, unknown>;
    _mgtComponent: LiveComponent | null;
    isSelected(): boolean;
    setSelected(sel: boolean): void;
    getSpeed(): number;
    isSpeedReversed(): boolean;
    isMGT(): boolean;
    isAdjustmentLayer(): boolean;
    getMGTComponent(): LiveComponent | null;
    move(deltaTime: MockTime): void;
    remove(ripple: boolean, align: boolean): void;
    _trackClips: LiveClip[];
  }

  function defaultVideoComponents(): MockScenarioComponent[] {
    return [
      {
        displayName: 'Motion',
        matchName: 'AE.ADBE Motion',
        params: [
          { displayName: 'Position', value: [0.5, 0.5] },
          { displayName: 'Scale', value: 100 },
          { displayName: 'Rotation', value: 0 },
          { displayName: 'Anchor Point', value: [0.5, 0.5] },
        ],
      },
      {
        displayName: 'Opacity',
        matchName: 'AE.ADBE Opacity',
        params: [{ displayName: 'Opacity', value: 100 }],
      },
      {
        displayName: 'Time Remapping',
        matchName: 'AE.ADBE TimeRemapping',
        params: [{ displayName: 'Speed', value: 100 }],
      },
    ];
  }

  function defaultAudioComponents(): MockScenarioComponent[] {
    return [
      {
        displayName: 'Volume',
        matchName: 'AE.ADBE AudVolume',
        params: [{ displayName: 'Level', value: 0.1778279410038923 }],
      },
    ];
  }

  function buildClip(raw: MockScenarioClip, trackClips: LiveClip[], trackType: 'video' | 'audio'): LiveClip {
    const compsRaw =
      raw.components && raw.components.length > 0
        ? raw.components
        : trackType === 'audio'
          ? defaultAudioComponents()
          : defaultVideoComponents();
    const comps = compsRaw.map(createComponent);
    const mgtComp = raw.isMogrt
      ? createComponent({
          displayName: 'Essential Graphics',
          matchName: 'AE.ADBE Text',
          params: raw.mogrtParams ?? [
            { displayName: 'TX Text', value: raw.name },
            { displayName: 'TX Active Word', value: 0 },
            { displayName: 'TX Font Size', value: 64 },
            { displayName: 'TX Primary Color', value: [1, 1, 1, 1] },
          ],
        })
      : null;

    let pi = raw.projectItemNodeId ? (projectItemIndex.get(raw.projectItemNodeId) ?? null) : null;
    if (!pi && (raw.mediaPath || raw.offline || raw.isSequence)) {
      pi = buildProjectItem(
        {
          nodeId: raw.projectItemNodeId ?? nextNodeId('pi'),
          name: raw.name,
          mediaPath: raw.mediaPath ?? null,
          type: raw.isSequence ? 'sequence' : 'clip',
          offline: Boolean(raw.offline),
          ...(raw.nestedSequenceId ? { nestedSequenceId: raw.nestedSequenceId } : {}),
        },
        '',
      );
      rootItem._children.push(pi);
      indexItem(pi);
    }

    const clip: LiveClip = {
      nodeId: raw.nodeId,
      name: raw.name,
      start: makeTime(raw.startTicks),
      end: makeTime(raw.endTicks),
      inPoint: makeTime(raw.inTicks ?? '0'),
      outPoint: makeTime(
        raw.outTicks ?? String(BigInt(raw.endTicks) - BigInt(raw.startTicks)),
      ),
      disabled: Boolean(raw.disabled),
      _selected: Boolean(raw.selected),
      _speed: raw.speed ?? 1,
      _reversed: Boolean(raw.reversed),
      _isMogrt: Boolean(raw.isMogrt),
      _isAdj: Boolean(raw.isAdjustmentLayer),
      mediaType: raw.mediaType ?? (trackType === 'audio' ? 'audio' : 'video'),
      projectItem: pi,
      _components: comps,
      components: makeArrayCollection(comps, 'numItems'),
      _mgtComponent: mgtComp,
      _trackClips: trackClips,
      isSelected() {
        return this._selected;
      },
      setSelected(sel: boolean) {
        this._selected = Boolean(sel);
      },
      getSpeed() {
        return this._speed;
      },
      isSpeedReversed() {
        return this._reversed;
      },
      isMGT() {
        return this._isMogrt;
      },
      isAdjustmentLayer() {
        return this._isAdj;
      },
      getMGTComponent() {
        return this._mgtComponent;
      },
      move(deltaTime: MockTime) {
        const delta = BigInt(deltaTime.ticks);
        const nextStart = BigInt(this.start.ticks) + delta;
        const nextEnd = BigInt(this.end.ticks) + delta;
        this.start = makeTime(String(nextStart < 0n ? 0n : nextStart));
        this.end = makeTime(String(nextEnd < 0n ? 0n : nextEnd));
      },
      remove(ripple: boolean) {
        const idx = this._trackClips.indexOf(this);
        if (idx === -1) return;
        const dur = BigInt(this.end.ticks) - BigInt(this.start.ticks);
        const oldEnd = BigInt(this.end.ticks);
        this._trackClips.splice(idx, 1);
        if (ripple && dur > 0n) {
          for (const c of this._trackClips) {
            if (BigInt(c.start.ticks) >= oldEnd) {
              c.start = makeTime(String(BigInt(c.start.ticks) - dur));
              c.end = makeTime(String(BigInt(c.end.ticks) - dur));
            }
          }
        }
      },
    };
    return clip;
  }

  interface LiveTrack {
    name: string;
    _muted: boolean;
    _locked: boolean;
    _solo: boolean;
    _clips: LiveClip[];
    clips: Record<string, unknown>;
    isMuted(): boolean;
    setMute(v: number): void;
    isLocked(): boolean;
    isSolo(): boolean;
    overwriteClip(item: LiveProjectItem, time: MockTime): LiveClip;
    insertClip(item: LiveProjectItem, time: MockTime): LiveClip;
  }

  function buildTrack(raw: MockScenarioTrack, trackType: 'video' | 'audio'): LiveTrack {
    const clips: LiveClip[] = [];
    for (const c of raw.clips) {
      clips.push(buildClip(c, clips, trackType));
    }
    const place = (item: LiveProjectItem, time: MockTime, isInsert: boolean): LiveClip => {
      const start = BigInt(time.ticks);
      const dur = 5n * TICKS_PER_SECOND;
      if (isInsert) {
        for (const existing of clips) {
          if (BigInt(existing.start.ticks) >= start) {
            existing.start = makeTime(String(BigInt(existing.start.ticks) + dur));
            existing.end = makeTime(String(BigInt(existing.end.ticks) + dur));
          }
        }
      }
      const created = buildClip(
        {
          nodeId: nextNodeId('clip'),
          name: item.name,
          startTicks: String(start),
          endTicks: String(start + dur),
          projectItemNodeId: item.nodeId,
          mediaPath: item._mediaPath,
          mediaType: trackType === 'audio' ? 'audio' : item.name.endsWith('.png') ? 'image' : 'video',
        },
        clips,
        trackType,
      );
      clips.push(created);
      clips.sort((a, b) => (BigInt(a.start.ticks) < BigInt(b.start.ticks) ? -1 : 1));
      return created;
    };
    return {
      name: raw.name,
      _muted: Boolean(raw.muted),
      _locked: Boolean(raw.locked),
      _solo: Boolean(raw.solo),
      _clips: clips,
      clips: makeArrayCollection(clips, 'numItems'),
      isMuted() {
        return this._muted;
      },
      setMute(v: number) {
        this._muted = Boolean(v);
      },
      isLocked() {
        return this._locked;
      },
      isSolo() {
        return this._solo;
      },
      overwriteClip(item: LiveProjectItem, time: MockTime) {
        return place(item, time, false);
      },
      insertClip(item: LiveProjectItem, time: MockTime) {
        return place(item, time, true);
      },
    };
  }

  interface LiveMarker {
    guid: string;
    start: MockTime;
    end: MockTime;
    name: string;
    comments: string;
    colorIndex: number;
    type: string;
    getColorByIndex(): number;
    setColorByIndex(i: number): void;
  }

  interface LiveSequence {
    sequenceID: string;
    name: string;
    timebase: string;
    zeroPoint: string;
    _width: number;
    _height: number;
    _dropFrame: boolean;
    _sampleRate: number;
    _playhead: string;
    _inTicks: string;
    _outTicks: string;
    _videoTracks: LiveTrack[];
    _audioTracks: LiveTrack[];
    _captionTracks: { clips: { nodeId: string; start: MockTime; end: MockTime; captionText: string }[] }[];
    _markers: LiveMarker[];
    videoTracks: Record<string, unknown>;
    audioTracks: Record<string, unknown>;
    captionTracks: Record<string, unknown>;
    markers: {
      getFirstMarker(): LiveMarker | null;
      getNextMarker(m: LiveMarker): LiveMarker | null;
      createMarker(sec: number): LiveMarker;
      deleteMarker(m: LiveMarker): void;
    };
    end: string;
    getSettings(): Record<string, unknown>;
    getPlayerPosition(): MockTime;
    setPlayerPosition(ticks: string): void;
    getInPointAsTime(): MockTime;
    getOutPointAsTime(): MockTime;
    setInPoint(secOrTime: number | string | MockTime): void;
    setOutPoint(secOrTime: number | string | MockTime): void;
    clone(): boolean;
    createCaptionTrack(item: LiveProjectItem, startSec: number, format?: number): number;
    removeCaptionTrack(index: number): boolean;
    importMGT(path: string, ticks: string, vTrack: number, aTrack: number): LiveClip;
    exportAsMediaDirect(outPath: string, presetPath: string, workAreaType: number): boolean;
  }

  const sequences: LiveSequence[] = [];

  function buildSequence(raw: MockScenarioSequence): LiveSequence {
    const vTracks = raw.videoTracks.map((t) => buildTrack(t, 'video'));
    const aTracks = raw.audioTracks.map((t) => buildTrack(t, 'audio'));
    const capTracks: { clips: { nodeId: string; start: MockTime; end: MockTime; captionText: string }[] }[] = [];
    const markers: LiveMarker[] = (raw.markers ?? []).map((m) => ({
      guid: m.guid,
      start: makeTime(m.startTicks),
      end: makeTime(m.endTicks),
      name: m.name,
      comments: m.comments ?? '',
      colorIndex: m.colorIndex ?? 0,
      type: 'Comment',
      getColorByIndex() {
        return this.colorIndex;
      },
      setColorByIndex(i: number) {
        this.colorIndex = i;
      },
    }));

    const seq: LiveSequence = {
      sequenceID: raw.sequenceId,
      name: raw.name,
      timebase: raw.timebase,
      zeroPoint: '0',
      _width: raw.width,
      _height: raw.height,
      _dropFrame: Boolean(raw.dropFrame),
      _sampleRate: raw.audioSampleRate ?? 48000,
      _playhead: raw.playheadTicks ?? '0',
      _inTicks: raw.inTicks ?? '0',
      _outTicks: raw.outTicks ?? '0',
      _videoTracks: vTracks,
      _audioTracks: aTracks,
      _captionTracks: capTracks,
      _markers: markers,
      videoTracks: makeArrayCollection(vTracks, 'numTracks'),
      audioTracks: makeArrayCollection(aTracks, 'numTracks'),
      captionTracks: makeArrayCollection(
        capTracks as unknown as Record<string, unknown>[],
        'numTracks',
      ),
      markers: {
        getFirstMarker: () => markers[0] ?? null,
        getNextMarker: (m: LiveMarker) => {
          const idx = markers.indexOf(m);
          return idx >= 0 && idx + 1 < markers.length ? (markers[idx + 1] ?? null) : null;
        },
        createMarker: (sec: number) => {
          const ticks = String(Math.round(sec * Number(TICKS_PER_SECOND)));
          const mk: LiveMarker = {
            guid: nextNodeId('mk'),
            start: makeTime(ticks),
            end: makeTime(ticks),
            name: '',
            comments: '',
            colorIndex: 0,
            type: 'Comment',
            getColorByIndex() {
              return this.colorIndex;
            },
            setColorByIndex(i: number) {
              this.colorIndex = i;
            },
          };
          markers.push(mk);
          return mk;
        },
        deleteMarker: (m: LiveMarker) => {
          const idx = markers.indexOf(m);
          if (idx >= 0) markers.splice(idx, 1);
        },
      },
      get end(): string {
        let maxEnd = 0n;
        for (const tr of [...vTracks, ...aTracks]) {
          for (const cl of tr._clips) {
            const ce = BigInt(cl.end.ticks);
            if (ce > maxEnd) maxEnd = ce;
          }
        }
        return String(maxEnd);
      },
      getSettings() {
        return {
          videoFrameWidth: this._width,
          videoFrameHeight: this._height,
          videoPixelAspectRatio: 1,
          audioSampleRate: this._sampleRate,
          videoDisplayFormat: this._dropFrame ? 102 : 101,
        };
      },
      getPlayerPosition() {
        return makeTime(this._playhead);
      },
      setPlayerPosition(ticks: string) {
        this._playhead = String(ticks);
      },
      getInPointAsTime() {
        return makeTime(this._inTicks);
      },
      getOutPointAsTime() {
        return makeTime(this._outTicks);
      },
      setInPoint(secOrTime: number | string | MockTime) {
        if (typeof secOrTime === 'object' && secOrTime && 'ticks' in secOrTime) {
          this._inTicks = String(secOrTime.ticks);
        } else {
          this._inTicks = String(Math.round(Number(secOrTime) * Number(TICKS_PER_SECOND)));
        }
      },
      setOutPoint(secOrTime: number | string | MockTime) {
        if (typeof secOrTime === 'object' && secOrTime && 'ticks' in secOrTime) {
          this._outTicks = String(secOrTime.ticks);
        } else {
          this._outTicks = String(Math.round(Number(secOrTime) * Number(TICKS_PER_SECOND)));
        }
      },
      clone() {
        const snapshot = serializeSequence(this);
        snapshot.sequenceId = nextNodeId('seq');
        const copy = buildSequence(snapshot);
        sequences.push(copy);
        return true;
      },
      createCaptionTrack(item: LiveProjectItem) {
        const srtText = item._mediaPath && fs.existsSync(item._mediaPath) ? fs.readTextSync(item._mediaPath) : '';
        const capClips: { nodeId: string; start: MockTime; end: MockTime; captionText: string }[] = [];
        const blocks = srtText.replace(/^\uFEFF/, '').trim().split(/\r?\n\r?\n/);
        for (const b of blocks) {
          const lines = b.split(/\r?\n/);
          if (lines.length < 3) continue;
          const m = lines[1]?.match(
            /(\d{2}):(\d{2}):(\d{2}),(\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2}),(\d{3})/,
          );
          if (!m) continue;
          const sSec =
            Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
          const eSec =
            Number(m[5]) * 3600 + Number(m[6]) * 60 + Number(m[7]) + Number(m[8]) / 1000;
          capClips.push({
            nodeId: nextNodeId('cap'),
            start: makeTime(String(Math.round(sSec * Number(TICKS_PER_SECOND)))),
            end: makeTime(String(Math.round(eSec * Number(TICKS_PER_SECOND)))),
            captionText: lines.slice(2).join('\n'),
          });
        }
        const entry = {
          clips: makeArrayCollection(capClips, 'numItems') as unknown as typeof capClips,
        };
        capTracks.push(entry);
        return capTracks.length - 1;
      },
      removeCaptionTrack(index: number) {
        if (index < 0 || index >= capTracks.length) return false;
        capTracks.splice(index, 1);
        return true;
      },
      importMGT(mogrtPath: string, ticks: string, vTrack: number) {
        while (vTracks.length <= vTrack) {
          vTracks.push(buildTrack({ name: `V${vTracks.length + 1}`, clips: [] }, 'video'));
        }
        const tr = vTracks[vTrack]!;
        const start = BigInt(ticks);
        const clip = buildClip(
          {
            nodeId: nextNodeId('mogrt'),
            name: fs.basename(mogrtPath),
            startTicks: String(start),
            endTicks: String(start + 3n * TICKS_PER_SECOND),
            mediaPath: mogrtPath,
            isMogrt: true,
            mediaType: 'graphic',
          },
          tr._clips,
          'video',
        );
        tr._clips.push(clip);
        return clip;
      },
      exportAsMediaDirect(outPath: string) {
        fs.writeTextSync(outPath, 'MOCK_AUDIO_MIX');
        return true;
      },
    };
    return seq;
  }

  for (const s of data.sequences) {
    sequences.push(buildSequence(s));
  }

  const project = {
    name: data.projectName,
    path: data.projectPath,
    documentID: data.documentID,
    rootItem,
    sequences: makeArrayCollection(sequences, 'numSequences'),
    activeSequence:
      sequences.find((s) => s.sequenceID === data.activeSequenceId) ?? sequences[0] ?? null,
    openSequence(seqId: string) {
      const found = sequences.find((s) => s.sequenceID === seqId);
      if (found) this.activeSequence = found;
    },
    importFiles(paths: string[], _suppressUI: boolean, targetBin: LiveProjectItem) {
      for (const p of paths) {
        const item = buildProjectItem(
          {
            nodeId: nextNodeId('pi'),
            name: fs.basename(p),
            mediaPath: p,
            type: 'clip',
          },
          targetBin.treePath,
        );
        targetBin._children.push(item);
        indexItem(item);
      }
      return true;
    },
    save() {
      return true;
    },
  };

  const VIDEO_EFFECTS = [
    'Gaussian Blur',
    'Transform',
    'Lumetri Color',
    'Warp Stabilizer',
    'Corner Pin',
    'Drop Shadow',
    'Crop',
  ];
  const AUDIO_EFFECTS = ['Parametric Equalizer', 'DeNoise', 'Hard Limiter', 'Studio Reverb'];
  const VIDEO_TRANSITIONS = ['Cross Dissolve', 'Dip to Black', 'Morph Cut', 'Push', 'Slide'];
  const AUDIO_TRANSITIONS = ['Constant Power', 'Constant Gain', 'Exponential Fade'];

  const qe = {
    project: {
      getVideoEffectList: () => VIDEO_EFFECTS,
      getAudioEffectList: () => AUDIO_EFFECTS,
      getVideoTransitionList: () => VIDEO_TRANSITIONS,
      getAudioTransitionList: () => AUDIO_TRANSITIONS,
      getVideoEffectByName: (name: string) =>
        VIDEO_EFFECTS.includes(name) ? { name, matchName: `AE.ADBE ${name}` } : null,
      getAudioEffectByName: (name: string) =>
        AUDIO_EFFECTS.includes(name) ? { name, matchName: `AE.ADBE ${name}` } : null,
      getVideoTransitionByName: (name: string) =>
        VIDEO_TRANSITIONS.includes(name) ? { name } : null,
      getAudioTransitionByName: (name: string) =>
        AUDIO_TRANSITIONS.includes(name) ? { name } : null,
      getActiveSequence: () => {
        const active = project.activeSequence;
        if (!active) return null;
        const formatTc = (ticksStr: string): string => {
          const tpf = Number(active.timebase) || 10160640000;
          const totalTicks = BigInt(ticksStr) + BigInt(active.zeroPoint || '0');
          const nominalFps = Math.max(1, Math.round(Number(TICKS_PER_SECOND) / tpf));
          const totalFrames = Math.max(0, Math.round(Number(totalTicks) / tpf));
          let sep = ':';
          let displayFrames = totalFrames;
          if (active._dropFrame && (nominalFps === 30 || nominalFps === 60)) {
            sep = ';';
            const dropCount = nominalFps === 60 ? 4 : 2;
            const framesPer10Min = nominalFps * 600 - dropCount * 9;
            const framesPerMin = nominalFps * 60 - dropCount;
            const d = Math.floor(totalFrames / framesPer10Min);
            const m = totalFrames % framesPer10Min;
            displayFrames =
              m >= dropCount
                ? totalFrames + dropCount * 9 * d + dropCount * Math.floor((m - dropCount) / framesPerMin)
                : totalFrames + dropCount * 9 * d;
          }
          const ff = displayFrames % nominalFps;
          const totalSec = Math.floor(displayFrames / nominalFps);
          const ss = totalSec % 60;
          const totalMin = Math.floor(totalSec / 60);
          const mm = totalMin % 60;
          const hh = Math.floor(totalMin / 60);
          const pad2 = (n: number) => (n < 10 ? `0${n}` : String(n));
          return `${pad2(hh)}${sep}${pad2(mm)}${sep}${pad2(ss)}${sep}${pad2(ff)}`;
        };
        const parseTcToTicks = (tcStr: string): bigint => {
          const m = String(tcStr).match(/^(\d+)[:;](\d{2})[:;](\d{2})([:;])(\d{2})$/);
          if (!m) {
            throw new Error(`QE razor requires SMPTE timecode string, got: ${tcStr}`);
          }
          const tpf = BigInt(active.timebase || '10160640000');
          const nominalFps = Math.max(1, Math.round(Number(TICKS_PER_SECOND) / Number(tpf)));
          const hh = Number(m[1]);
          const mm = Number(m[2]);
          const ss = Number(m[3]);
          const isDf = m[4] === ';' || active._dropFrame;
          const ff = Number(m[5]);
          let totalFrames = ((hh * 60 + mm) * 60 + ss) * nominalFps + ff;
          if (isDf && (nominalFps === 30 || nominalFps === 60)) {
            const dropCount = nominalFps === 60 ? 4 : 2;
            const totalMinutes = hh * 60 + mm;
            totalFrames -= dropCount * (totalMinutes - Math.floor(totalMinutes / 10));
          }
          const rawTicks = BigInt(Math.max(0, totalFrames)) * tpf - BigInt(active.zeroPoint || '0');
          return rawTicks < 0n ? 0n : rawTicks;
        };
        const wrapTrack = (tr: LiveTrack) => ({
          get numItems(): number {
            return tr._clips.length;
          },
          razor(tcStr: string) {
            const cut = parseTcToTicks(tcStr);
            for (let i = 0; i < tr._clips.length; i++) {
              const cl = tr._clips[i]!;
              const cs = BigInt(cl.start.ticks);
              const ce = BigInt(cl.end.ticks);
              if (cut > cs && cut < ce) {
                const offset = cut - cs;
                const rightClip = buildClip(
                  {
                    nodeId: nextNodeId('clip'),
                    name: cl.name,
                    startTicks: String(cut),
                    endTicks: String(ce),
                    inTicks: String(BigInt(cl.inPoint.ticks) + offset),
                    outTicks: cl.outPoint.ticks,
                    speed: cl._speed,
                    reversed: cl._reversed,
                    disabled: cl.disabled,
                    projectItemNodeId: cl.projectItem?.nodeId ?? null,
                    mediaPath: cl.projectItem?._mediaPath ?? null,
                    mediaType: cl.mediaType,
                  },
                  tr._clips,
                  cl.mediaType === 'audio' ? 'audio' : 'video',
                );
                cl.end = makeTime(String(cut));
                cl.outPoint = makeTime(String(BigInt(cl.inPoint.ticks) + offset));
                tr._clips.splice(i + 1, 0, rightClip);
                break;
              }
            }
          },
          getItemAt(idx: number) {
            const cl = tr._clips[idx];
            if (!cl) return null;
            return {
              type: 'Clip',
              start: cl.start,
              addVideoEffect(fx: { name: string; matchName: string }) {
                const comp = createComponent({
                  displayName: fx.name,
                  matchName: fx.name === 'Transform' ? 'AE.ADBE Geometry2' : fx.matchName,
                  params:
                    fx.name === 'Transform'
                      ? [
                          { displayName: 'Position', value: [0.5, 0.5] },
                          { displayName: 'Scale', value: 100 },
                          { displayName: 'Rotation', value: 0 },
                          { displayName: 'Anchor Point', value: [0.5, 0.5] },
                          { displayName: 'Use Composition Shutter Angle', value: false },
                          { displayName: 'Shutter Angle', value: 180 },
                        ]
                      : [{ displayName: 'Amount', value: 10 }],
                });
                cl._components.push(comp);
              },
              addAudioEffect(fx: { name: string; matchName: string }) {
                cl._components.push(
                  createComponent({
                    displayName: fx.name,
                    matchName: fx.matchName,
                    params: [{ displayName: 'Bypass', value: false }],
                  }),
                );
              },
              addTransition() {
                return true;
              },
            };
          },
        });
        return {
          CTI: {
            get timecode(): string {
              return formatTc(active._playhead);
            },
          },
          exportFramePNG(_tc: string, outPath: string) {
            // Minimal valid 1x1 PNG signature bytes
            fs.writeBinarySync(
              outPath,
              new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            );
          },
          addTracks(videoCount: number, _vPos: number, audioCount: number, _aType?: number, _aPos?: number) {
            for (let i = 0; i < videoCount; i++) {
              active._videoTracks.push(
                buildTrack({ name: `V${active._videoTracks.length + 1}`, clips: [] }, 'video'),
              );
            }
            for (let i = 0; i < audioCount; i++) {
              active._audioTracks.push(
                buildTrack({ name: `A${active._audioTracks.length + 1}`, clips: [] }, 'audio'),
              );
            }
          },
          getVideoTrackAt: (i: number) =>
            active._videoTracks[i] ? wrapTrack(active._videoTracks[i]!) : null,
          getAudioTrackAt: (i: number) =>
            active._audioTracks[i] ? wrapTrack(active._audioTracks[i]!) : null,
          razor(tcStr: string) {
            for (const tr of [...active._videoTracks, ...active._audioTracks]) {
              wrapTrack(tr).razor(tcStr);
            }
          },
        };
      },
    },
  };

  const app = {
    version: '25.1.0',
    build: '25.1.0.99',
    locale: 'en_US',
    project,
    enableQE: () => true,
  };

  function serializeSequence(seq: LiveSequence): MockScenarioSequence {
    const serTrack = (tr: LiveTrack): MockScenarioTrack => ({
      name: tr.name,
      muted: tr._muted,
      locked: tr._locked,
      solo: tr._solo,
      clips: tr._clips.map((c) => ({
        nodeId: c.nodeId,
        name: c.name,
        startTicks: c.start.ticks,
        endTicks: c.end.ticks,
        inTicks: c.inPoint.ticks,
        outTicks: c.outPoint.ticks,
        speed: c._speed,
        reversed: c._reversed,
        disabled: c.disabled,
        selected: c._selected,
        mediaPath: c.projectItem?._mediaPath ?? null,
        projectItemNodeId: c.projectItem?.nodeId ?? null,
        isSequence: Boolean(c.projectItem?._isSeq),
        ...(c.projectItem?.nestedSequenceId ? { nestedSequenceId: c.projectItem.nestedSequenceId } : {}),
        isMogrt: c._isMogrt,
        isAdjustmentLayer: c._isAdj,
        offline: Boolean(c.projectItem?._offline),
        mediaType: c.mediaType,
        components: c._components.map((comp) => ({
          displayName: comp.displayName,
          matchName: comp.matchName,
          params: comp._params.map((p) => ({
            displayName: p.displayName,
            timeVarying: p._tv,
            value: deepClone(p._val),
            keys: deepClone(p._keys),
          })),
        })),
      })),
    });

    return {
      sequenceId: seq.sequenceID,
      name: seq.name,
      timebase: seq.timebase,
      width: seq._width,
      height: seq._height,
      dropFrame: seq._dropFrame,
      audioSampleRate: seq._sampleRate,
      playheadTicks: seq._playhead,
      inTicks: seq._inTicks,
      outTicks: seq._outTicks,
      videoTracks: seq._videoTracks.map(serTrack),
      audioTracks: seq._audioTracks.map(serTrack),
      markers: seq._markers.map((m) => ({
        guid: m.guid,
        startTicks: m.start.ticks,
        endTicks: m.end.ticks,
        name: m.name,
        comments: m.comments,
        colorIndex: m.colorIndex,
      })),
    };
  }

  const globals: Record<string, unknown> = {
    app,
    qe,
    Time: MockTime,
    File: function MockFile(p: string) {
      const parentPath = fs.dirname(p);
      return {
        fsName: p,
        get exists() {
          return fs.existsSync(p);
        },
        parent: {
          fsName: parentPath,
          get exists() {
            return fs.existsSync(parentPath);
          },
          create() {
            void fs.mkdir(parentPath);
            return true;
          },
        },
      };
    },
    Folder: function MockFolder(p: string) {
      return {
        fsName: p,
        get exists() {
          return fs.existsSync(p);
        },
        create() {
          void fs.mkdir(p);
          return true;
        },
      };
    },
    $: {
      os: 'Windows 11',
      fileName: 'texther.jsx',
      writeln: () => {},
    },
    ExternalObject: function MockExternalObject() {
      throw new Error('ExternalObject not found in mock');
    },
  };

  return {
    globals,
    fs,
    toJSON(): MockScenario {
      return {
        name: data.name,
        projectName: project.name,
        projectPath: project.path,
        documentID: project.documentID,
        activeSequenceId: project.activeSequence?.sequenceID ?? null,
        items: data.items,
        sequences: sequences.map(serializeSequence),
      };
    },
  };
}
