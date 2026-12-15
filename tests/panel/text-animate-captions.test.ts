// spec: FEATURES §1.4, §1.5, §2, §4 (Text Animate Reels Captions, Manual Animations, Localized Premiere Params, Transcribe & Caption Editor)
// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { type HostApi, type HostClient } from '../../src/bridge/host-api';
import {
  type AudioEdl,
  type ClipRef,
  type ClipSnapshot,
  type ComponentInfo,
  type HostCapabilities,
  type ParamRef,
  type ParamWriteOp,
  type SequenceSnapshot,
  type TrackSnapshot,
} from '../../src/bridge/host-types';
import { createMockPaths } from '../../src/bridge/index';
import { createMockEventBus } from '../../src/bridge/mock/mock-bus';
import { MemoryFileSystem } from '../../src/bridge/mock/ppro-dom/fs';
import { MemoryStore } from '../../src/bridge/storage/memory-store';
import { createSettingsStore } from '../../src/bridge/storage/settings-store';
import { REELS_STYLE_PRESETS } from '../../src/core/captions/data/reels-styles';
import { createCaptionSet, type CaptionSet } from '../../src/core/captionset/model';
import {
  findComponentByEffect,
  findLocalizedParam,
} from '../../src/core/premiere/effect-names';
import { type TranscriptJson } from '../../src/core/transcript/schema';
import { createUndoHistory } from '../../src/core/undo/history';
import { createI18n } from '../../src/panel/i18n/index';
import {
  createTextAnimateController,
  findEmptyCaptionTrack,
  REELS_IMPORT_BATCH_SIZE,
} from '../../src/panel/modules/text-animate/controller';
import {
  checkPolishGlyphCoverage,
  renderCaptionCardPngBytes,
} from '../../src/panel/modules/text-animate/raster-renderer';
import { renderTextAnimateView } from '../../src/panel/modules/text-animate/view';
import { createTranscribeController } from '../../src/panel/modules/transcribe/controller';
import { cleanupTranscribeView, renderTranscribeView } from '../../src/panel/modules/transcribe/view';
import { type ToolContext } from '../../src/panel/modules/types';
import { createBusyIndicator } from '../../src/panel/shell/busy-indicator';
import { createToastHost } from '../../src/panel/shell/toasts';

function makeTrack(
  index: number,
  clips: {
    startTicks: string;
    endTicks: string;
    selected?: boolean;
    isMogrt?: boolean;
    nodeId?: string;
    components?: ComponentInfo[];
  }[] = [],
  locked = false,
): TrackSnapshot {
  return {
    index,
    name: `V${index + 1}`,
    muted: false,
    locked,
    clips: clips.map((c, ci) => ({
      ref: {
        sequenceId: 'seq-1',
        trackType: 'video',
        trackIndex: index,
        clipIndex: ci,
        nodeId: c.nodeId ?? `c-${index}-${ci}`,
      },
      name: `clip-${ci}`,
      startTicks: c.startTicks,
      endTicks: c.endTicks,
      inTicks: '0',
      outTicks: c.endTicks,
      speed: 1,
      reversed: false,
      disabled: false,
      selected: c.selected ?? false,
      mediaPath: null,
      projectItemNodeId: null,
      isSequence: false,
      isMogrt: c.isMogrt ?? false,
      isAdjustmentLayer: false,
      offline: false,
      mediaType: 'video',
      ...(c.components ? { components: c.components } : {}),
    })),
  };
}

function makeSampleTranscript(wordCount = 3, language = 'pl'): TranscriptJson {
  const words =
    wordCount === 3
      ? [
          { i: 0, text: 'Cześć', start: 0.0, end: 0.4, p: 0.99, seg: 0 },
          { i: 1, text: 'świecie', start: 0.4, end: 0.9, p: 0.98, seg: 0 },
          { i: 2, text: 'dzisiaj', start: 1.0, end: 1.5, p: 0.97, seg: 0 },
        ]
      : Array.from({ length: wordCount }, (_, i) => ({
          i,
          text: `word${i}`,
          start: i * 0.4,
          end: (i + 1) * 0.4,
          p: 0.98,
          seg: 0,
        }));

  return {
    format: 'texther.transcript',
    version: 1,
    createdAt: '2026-01-01T00:00:00Z',
    engine: {
      name: 'whisper.cpp',
      version: '1.7.6',
      model: 'fast',
      vad: 'silero-v5.1.2',
      backend: 'vulkan',
    },
    language,
    task: 'transcribe',
    source: {
      kind: 'sequence',
      sequenceId: 'seq-1',
      sequenceName: 'index',
      projectKey: 'proj',
      range: { startSec: 0, endSec: 30 },
      tracks: [0],
      frameRate: { fps: 30, dropFrame: false },
    },
    durationSec: words[words.length - 1]?.end ?? 1.5,
    words,
    segments: [
      {
        i: 0,
        start: 0.0,
        end: words[words.length - 1]?.end ?? 1.5,
        text: words.map((w) => w.text).join(' '),
        firstWord: 0,
        lastWord: words.length - 1,
      },
    ],
  };
}

async function createTestToolContext(opts: {
  initialTracks: TrackSnapshot[];
  allowAddTracks?: boolean;
  placeDelayMs?: number;
  transcript?: TranscriptJson | null;
  shuffleImportOrder?: boolean;
  audioEdlClips?: AudioEdl['clips'];
  capsOverrides?: Partial<HostCapabilities>;
  helperFonts?: { family: string; styles: string[] }[];
  helperStartSpy?: () => Promise<void>;
  transcribeOverride?: ToolContext['helper']['transcribe'];
  helperInitialState?: 'ready' | 'stopped';
}) {
  const tracks: TrackSnapshot[] = opts.initialTracks.map((t) => ({
    ...t,
    clips: t.clips.map((c) => ({
      ...c,
      ...(c.components ? { components: c.components.map((cmp) => ({ ...cmp, params: [...cmp.params] })) } : {}),
    })),
  }));
  const placedCalls: Parameters<HostApi['clip.place']>[0][] = [];
  const importCalls: Parameters<HostApi['project.importFiles']>[0][] = [];
  const removeCalls: Parameters<HostApi['clip.remove']>[0][] = [];
  const effectAddCalls: Parameters<HostApi['effect.add']>[0][] = [];
  const paramWriteCalls: ParamWriteOp[][] = [];
  const paramClearCalls: ParamRef[][] = [];
  const srtCalls: Parameters<HostApi['captions.createTrackFromSrt']>[0][] = [];
  let addTracksCalls = 0;
  let importCounter = 0;

  const caps: HostCapabilities = {
    premiereVersion: '25.0',
    qe: true,
    exportFramePng: true,
    razor: true,
    trackItemDisabled: true,
    trackIsSolo: true,
    captionsCreate: true,
    captionsRead: true,
    mogrtImport: true,
    timeRemap: 'keys',
    interpolationTypes: true,
    bezierHandles: false,
    effectMatchNames: true,
    externalObject: false,
    probedAt: '2026-01-01T00:00:00Z',
    ...(opts.capsOverrides ?? {}),
  };

  const findClip = (ref: ClipRef): ClipSnapshot | undefined =>
    tracks.flatMap((t) => t.clips).find((c) => c.ref.nodeId === ref.nodeId);

  const host = {
    async call(method: keyof HostApi, ...args: unknown[]): Promise<unknown> {
      if (method === 'sequence.active') {
        return {
          sequenceId: 'seq-1',
          name: 'index',
          durationTicks: '7620480000000',
          fps: 30,
          width: 1080,
          height: 1920,
          isActive: true,
        };
      }
      if (method === 'sequence.snapshot') {
        const snap: SequenceSnapshot = {
          sequence: {
            sequenceId: 'seq-1',
            name: 'index',
            durationTicks: '7620480000000',
            fps: 30,
            width: 1080,
            height: 1920,
            isActive: true,
            frameRate: { ticksPerFrame: '8467200000', fps: 30, dropFrame: false },
            pixelAspect: 1,
            audioSampleRate: 48000,
            zeroPointTicks: '0',
            endTicks: '7620480000000',
          },
          videoTracks: tracks,
          audioTracks: [],
          playheadTicks: '0',
          inOut: { in: '0', out: '0', isSet: false },
        };
        return snap;
      }
      if (method === 'sequence.addTracks') {
        addTracksCalls++;
        if (opts.allowAddTracks === false) {
          throw new Error('QE_UNAVAILABLE');
        }
        const p = args[0] as { video: number; audio: number };
        for (let i = 0; i < p.video; i++) {
          tracks.push(makeTrack(tracks.length));
        }
        return undefined;
      }
      if (method === 'project.info') {
        return {
          name: 'Untitled.prproj',
          path: 'C:\\proj\\Untitled.prproj',
          documentID: 'd1',
          saved: true,
        };
      }
      if (method === 'project.importFiles') {
        const p = args[0] as Parameters<HostApi['project.importFiles']>[0];
        importCalls.push(p);
        const items = p.paths.map((path) => {
          const idx = importCounter++;
          return { nodeId: `node-${idx}`, treePath: path };
        });
        return opts.shuffleImportOrder ? [...items].reverse() : items;
      }
      if (method === 'clip.place') {
        if (opts.placeDelayMs) {
          await new Promise((r) => setTimeout(r, opts.placeDelayMs));
        }
        const p = args[0] as Parameters<HostApi['clip.place']>[0];
        placedCalls.push(p);
        const placedRef: ClipRef = {
          sequenceId: p.sequenceId ?? 'seq-1',
          trackType: p.trackType,
          trackIndex: p.trackIndex,
          clipIndex: placedCalls.length - 1,
          nodeId: `placed-${placedCalls.length}`,
        };
        const tr = tracks.find((t) => t.index === p.trackIndex);
        if (tr) {
          const start = BigInt(p.startTicks);
          const end = start + BigInt(p.durationTicks ?? '8467200000');
          tr.clips.push({
            ref: placedRef,
            name: `placed-${placedCalls.length}`,
            startTicks: start.toString(),
            endTicks: end.toString(),
            inTicks: '0',
            outTicks: end.toString(),
            speed: 1,
            reversed: false,
            disabled: false,
            selected: false,
            mediaPath: null,
            projectItemNodeId: p.itemNodeId,
            isSequence: false,
            isMogrt: false,
            isAdjustmentLayer: false,
            offline: false,
            mediaType: 'image',
          });
        }
        return placedRef;
      }
      if (method === 'clip.remove') {
        const p = args[0] as Parameters<HostApi['clip.remove']>[0];
        removeCalls.push(p);
        const rmIds = new Set(p.clips.map((c) => c.nodeId));
        for (const tr of tracks) {
          tr.clips = tr.clips.filter((c) => !rmIds.has(c.ref.nodeId));
        }
        return undefined;
      }
      if (method === 'clip.components') {
        const p = args[0] as Parameters<HostApi['clip.components']>[0];
        return findClip(p.clip)?.components ?? [];
      }
      if (method === 'effect.list') {
        return [
          { kind: 'video', displayName: 'Gaussian Blur', matchName: 'AE.ADBE Gaussian Blur 2' },
          { kind: 'video', displayName: 'Crop', matchName: 'AE.ADBE Crop' },
        ];
      }
      if (method === 'effect.add') {
        const p = args[0] as Parameters<HostApi['effect.add']>[0];
        effectAddCalls.push(p);
        const addedRefs = [];
        for (const cref of p.clips) {
          const clip = findClip(cref);
          if (clip) {
            clip.components = clip.components ?? [];
            const compIndex = clip.components.length;
            clip.components.push({
              index: compIndex,
              displayName: p.effect.displayName,
              matchName: p.effect.matchName,
              params:
                p.effect.matchName === 'AE.ADBE Gaussian Blur 2'
                  ? [{ index: 0, displayName: 'Rozmycie', timeVarying: false, value: 0 }]
                  : [{ index: 0, displayName: 'Value', timeVarying: false, value: 0 }],
            });
            addedRefs.push({
              ...cref,
              componentIndex: compIndex,
              matchName: p.effect.matchName,
            });
          }
        }
        return addedRefs;
      }
      if (method === 'param.write') {
        const p = args[0] as Parameters<HostApi['param.write']>[0];
        paramWriteCalls.push(p.ops);
        return { applied: p.ops.length };
      }
      if (method === 'param.clearKeys') {
        const p = args[0] as Parameters<HostApi['param.clearKeys']>[0];
        paramClearCalls.push(p.params);
        return undefined;
      }
      if (method === 'audio.edl') {
        const edl: AudioEdl = {
          sampleRate: 48000,
          range: { startTicks: '0', endTicks: '7620480000000' },
          clips:
            opts.audioEdlClips ?? [
              {
                mediaPath: 'C:\\media\\voice.wav',
                srcInSec: 0,
                srcOutSec: 5,
                timelineStartSec: 0,
                timelineEndSec: 5,
                speed: 1,
                gainDb: 0,
                trackIndex: 0,
                channel: 'mix',
              },
            ],
          unsupported: [],
        };
        return edl;
      }
      if (method === 'captions.createTrackFromSrt') {
        const p = args[0] as Parameters<HostApi['captions.createTrackFromSrt']>[0];
        srtCalls.push(p);
        return { trackIndex: 0 };
      }
      throw new Error(`Unexpected host call: ${String(method)}`);
    },
    async capabilities() {
      return caps;
    },
    invalidateCapabilities() {},
  } as HostClient;

  const store = new MemoryStore();
  if (opts.transcript !== null) {
    await store.writeJson('transcripts/seq-1.json', opts.transcript ?? makeSampleTranscript());
  }
  const fs = new MemoryFileSystem();
  const paths = createMockPaths();
  const bus = createMockEventBus(false);
  const i18n = createI18n('en');
  const toast = createToastHost(bus);
  const appEl = document.createElement('div');
  const busy = createBusyIndicator({ appEl, bus, toast: toast.controller, i18n, initialMode: 'banner' });
  const settings = createSettingsStore(store, bus);
  await settings.load();

  let helperState: 'ready' | 'stopped' = opts.helperInitialState ?? 'ready';
  const defaultTranscribe: ToolContext['helper']['transcribe'] = async (req) => ({
    jobId: 'job-1',
    progress$: {
      subscribe(fn) {
        fn({ progress: 0.5, stage: 'decoding' });
        return () => {};
      },
    },
    result: Promise.resolve({
      version: 1 as const,
      language: req.language === 'auto' ? 'en' : req.language,
      model: req.model,
      durationSec: 1.5,
      createdAt: '2026-01-01T00:00:00Z',
      segments: [
        {
          id: 0,
          start: 0,
          end: 1.5,
          text: 'Hello fresh world',
          words: [
            { text: 'Hello', start: 0.0, end: 0.5, p: 0.99 },
            { text: 'fresh', start: 0.5, end: 1.0, p: 0.98 },
            { text: 'world', start: 1.0, end: 1.5, p: 0.97 },
          ],
        },
      ],
    }),
    cancel: async () => {},
  });

  const ctx: ToolContext = {
    host,
    helper: {
      status: () => ({ state: helperState }),
      start: async () => {
        helperState = 'ready';
        if (opts.helperStartSpy) await opts.helperStartSpy();
      },
      stop: async () => {
        helperState = 'stopped';
      },
      models: async () => {
        if (helperState !== 'ready') throw new Error('Helper not running');
        return [];
      },
      fonts: async () => opts.helperFonts ?? [{ family: 'Roboto', styles: ['Regular'] }],
      transcribe: opts.transcribeOverride ?? defaultTranscribe,
    } as unknown as ToolContext['helper'],
    store,
    fs,
    paths,
    bus,
    settings,
    i18n,
    toast: toast.controller,
    busy: busy.controller,
    undo: createUndoHistory(),
    caps,
    clock: { now: () => 1700000000000 },
    openTab: () => {},
  };

  return {
    ctx,
    fs,
    store,
    tracks,
    placedCalls,
    importCalls,
    removeCalls,
    effectAddCalls,
    paramWriteCalls,
    paramClearCalls,
    srtCalls,
    getAddTracksCalls: () => addTracksCalls,
    cleanup: () => {
      busy.destroy();
      toast.destroy();
    },
  };
}

describe('Text Animate TikTok word-by-word captions safety & layout', () => {
  it('findEmptyCaptionTrack never picks V1 and skips locked or overlapping tracks', () => {
    const start = 0n;
    const end = 500_000_000_000n;
    expect(findEmptyCaptionTrack([makeTrack(0)], start, end)).toBeNull();
    expect(
      findEmptyCaptionTrack(
        [
          makeTrack(0, [{ startTicks: '0', endTicks: '900000000000' }]),
          makeTrack(1, [], true),
          makeTrack(2, [{ startTicks: '100000000000', endTicks: '200000000000' }]),
          makeTrack(3, []),
        ],
        start,
        end,
      ),
    ).toBe(3);
    expect(
      findEmptyCaptionTrack(
        [makeTrack(0, [{ startTicks: '0', endTicks: '900000000000' }]), makeTrack(1, [])],
        start,
        end,
      ),
    ).toBe(1);
  });

  it('adds a new V2 track when only V1 exists and places captions with sequenceId', async () => {
    const env = await createTestToolContext({
      initialTracks: [makeTrack(0, [{ startTicks: '0', endTicks: '7620480000000' }])],
      allowAddTracks: true,
    });
    const ctrl = createTextAnimateController(env.ctx);
    const count = await ctrl.applyReelsCaptions();

    expect(env.getAddTracksCalls()).toBe(1);
    expect(count).toBeGreaterThan(0);
    expect(env.placedCalls.length).toBe(count);
    expect(env.placedCalls.every((c) => c.trackIndex === 1)).toBe(true);
    expect(env.placedCalls.every((c) => c.sequenceId === 'seq-1')).toBe(true);
    env.cleanup();
  });

  it('refuses to overwrite V1 when no empty V2+ track can be created', async () => {
    const env = await createTestToolContext({
      initialTracks: [makeTrack(0, [{ startTicks: '0', endTicks: '7620480000000' }])],
      allowAddTracks: false,
    });
    const ctrl = createTextAnimateController(env.ctx);
    const count = await ctrl.applyReelsCaptions();

    expect(count).toBe(0);
    expect(env.placedCalls.length).toBe(0);
    env.cleanup();
  });

  it('guards against concurrent double-click Generate calls and toggles reelsBusy', async () => {
    const env = await createTestToolContext({
      initialTracks: [makeTrack(0), makeTrack(1)],
      placeDelayMs: 15,
    });
    const ctrl = createTextAnimateController(env.ctx);
    const busyStates: boolean[] = [];
    ctrl.subscribe(() => busyStates.push(ctrl.getState().reelsBusy));

    const [first, second] = await Promise.all([ctrl.applyReelsCaptions(), ctrl.applyReelsCaptions()]);
    expect(first).toBeGreaterThan(0);
    expect(second).toBe(0);
    expect(busyStates).toContain(true);
    expect(ctrl.getState().reelsBusy).toBe(false);
    env.cleanup();
  });

  it('uses contrasting dark text on Boxed Amber keyword pills instead of invisible yellow-on-yellow', () => {
    const origCreate = document.createElement.bind(document);
    const fills: { op: 'pill' | 'text'; text?: string; fillStyle: string }[] = [];

    const spy = vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      if (tagName.toLowerCase() !== 'canvas') return origCreate(tagName);
      let currentFill = '';
      const fakeCtx = {
        get fillStyle() {
          return currentFill;
        },
        set fillStyle(v: string) {
          currentFill = v;
        },
        font: '',
        clearRect: () => {},
        save: () => {},
        restore: () => {},
        beginPath: () => {},
        moveTo: () => {},
        lineTo: () => {},
        quadraticCurveTo: () => {},
        closePath: () => {},
        fill: () => fills.push({ op: 'pill', fillStyle: currentFill }),
        translate: () => {},
        scale: () => {},
        strokeText: () => {},
        fillText: (text: string) => fills.push({ op: 'text', text, fillStyle: currentFill }),
        measureText: (text: string) => ({ width: text.length * 36 }),
      };
      return {
        width: 0,
        height: 0,
        getContext: () => fakeCtx,
        toDataURL: () => '',
      } as unknown as HTMLCanvasElement;
    }) as typeof document.createElement);

    try {
      const boxedAmber = REELS_STYLE_PRESETS.find((s) => s.id === 'boxed-amber')!;
      renderCaptionCardPngBytes({
        lines: ['Normal KEYWORD'],
        styledLines: [
          {
            words: [
              { id: 0, text: 'Normal', keyword: false },
              { id: 1, text: 'KEYWORD', keyword: true },
            ],
          },
        ],
        activeWordId: 0,
        style: boxedAmber,
        safeArea: 'tiktok',
        fontFamily: 'Montserrat',
        fontSizePx: 68,
        color: '#FFFFFF',
        width: 1080,
        height: 1920,
      });

      const keywordPill = fills.find((f) => f.op === 'pill' && f.fillStyle === boxedAmber.keyword.color);
      const keywordText = fills.find((f) => f.op === 'text' && f.text === 'KEYWORD');
      expect(keywordPill).toBeDefined();
      expect(keywordText).toBeDefined();
      expect(keywordText!.fillStyle).not.toBe(boxedAmber.keyword.color);
      expect(keywordText!.fillStyle).toBe(boxedAmber.highlight.textColor ?? '#111827');
    } finally {
      spy.mockRestore();
    }
  });

  it('only highlights keywords in "both" mode and never in "active-word" mode', async () => {
    const origCreate = document.createElement.bind(document);
    const pillColorsSeen: string[] = [];
    const spy = vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      if (tagName.toLowerCase() !== 'canvas') return origCreate(tagName);
      let currentFill = '';
      const fakeCtx = {
        get fillStyle() {
          return currentFill;
        },
        set fillStyle(v: string) {
          currentFill = v;
        },
        font: '',
        clearRect: () => {},
        save: () => {},
        restore: () => {},
        beginPath: () => {},
        moveTo: () => {},
        lineTo: () => {},
        quadraticCurveTo: () => {},
        closePath: () => {},
        fill: () => pillColorsSeen.push(currentFill),
        translate: () => {},
        scale: () => {},
        strokeText: () => {},
        fillText: () => {},
        measureText: (text: string) => ({ width: text.length * 30 }),
      };
      return {
        width: 0,
        height: 0,
        getContext: () => fakeCtx,
        toDataURL: () => '',
      } as unknown as HTMLCanvasElement;
    }) as typeof document.createElement);

    try {
      const boxedAmber = REELS_STYLE_PRESETS.find((s) => s.id === 'boxed-amber')!;
      const env1 = await createTestToolContext({
        initialTracks: [makeTrack(0), makeTrack(1)],
      });
      const ctrl1 = createTextAnimateController(env1.ctx);
      ctrl1.dispatch({ type: 'setReelsStyle', styleId: 'boxed-amber' });
      ctrl1.dispatch({ type: 'setReelsAutoKeywords', value: true });
      ctrl1.dispatch({ type: 'setReelsHighlightMode', mode: 'active-word' });
      await ctrl1.applyReelsCaptions();
      expect(pillColorsSeen).not.toContain(boxedAmber.keyword.color);
      env1.cleanup();

      pillColorsSeen.length = 0;
      const env2 = await createTestToolContext({
        initialTracks: [makeTrack(0), makeTrack(1)],
      });
      const ctrl2 = createTextAnimateController(env2.ctx);
      ctrl2.dispatch({ type: 'setReelsStyle', styleId: 'boxed-amber' });
      ctrl2.dispatch({ type: 'setReelsAutoKeywords', value: true });
      ctrl2.dispatch({ type: 'setReelsHighlightMode', mode: 'both' });
      await ctrl2.applyReelsCaptions();
      expect(pillColorsSeen).toContain(boxedAmber.keyword.color);
      env2.cleanup();
    } finally {
      spy.mockRestore();
    }
  });

  it('checkPolishGlyphCoverage detects missing Polish glyphs by comparing against monospace/serif fallbacks', () => {
    const origCreate = document.createElement.bind(document);
    const spy = vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      if (tagName.toLowerCase() !== 'canvas') return origCreate(tagName);
      let curFont = '';
      const fakeCtx = {
        get font() {
          return curFont;
        },
        set font(v: string) {
          curFont = v;
        },
        clearRect: () => {},
        fillText: () => {},
        measureText: (text: string) => {
          const isPolish = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/.test(text);
          if (curFont.includes('GoodPolishFont')) {
            return { width: text.length * (isPolish ? 17 : 15) };
          }
          if (curFont.includes('MissingPolishFont')) {
            // ASCII rendered in font, Polish falls back to monospace/serif width
            if (!isPolish) return { width: text.length * 16 };
            return { width: text.length * (curFont.includes('serif') ? 13 : 12) };
          }
          if (curFont.includes('serif')) return { width: text.length * 13 };
          return { width: text.length * 12 };
        },
      };
      return {
        width: 64,
        height: 36,
        getContext: () => fakeCtx,
      } as unknown as HTMLCanvasElement;
    }) as typeof document.createElement);

    try {
      expect(checkPolishGlyphCoverage('GoodPolishFont')).toBe(true);
      expect(checkPolishGlyphCoverage('MissingPolishFont')).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  it('batch-imports rendered PNGs in chunks preserving exact path order even if host returns shuffled items', async () => {
    const totalWords = REELS_IMPORT_BATCH_SIZE + 15; // 55 words -> 2 batch calls (40 + 15)
    const env = await createTestToolContext({
      initialTracks: [makeTrack(0), makeTrack(1)],
      transcript: makeSampleTranscript(totalWords, 'en'),
      shuffleImportOrder: true,
    });
    const ctrl = createTextAnimateController(env.ctx);
    ctrl.dispatch({ type: 'setReelsWordsPerCard', value: 1 });
    const placed = await ctrl.applyReelsCaptions();

    expect(placed).toBe(totalWords);
    expect(env.importCalls.length).toBe(2);
    expect(env.importCalls[0]!.paths.length).toBe(REELS_IMPORT_BATCH_SIZE);
    expect(env.importCalls[1]!.paths.length).toBe(15);
    // First placed clip must match the first PNG (node-0), NOT the shuffled last item (node-39)
    expect(env.placedCalls[0]!.itemNodeId).toBe('node-0');
    expect(env.placedCalls[1]!.itemNodeId).toBe('node-1');
    expect(env.placedCalls[REELS_IMPORT_BATCH_SIZE]!.itemNodeId).toBe(`node-${REELS_IMPORT_BATCH_SIZE}`);
    env.cleanup();
  });

  it('re-transcribes when language changes and cleanly replaces previous caption run on Regenerate', async () => {
    const transcribeSpy = vi.fn();
    const env = await createTestToolContext({
      initialTracks: [makeTrack(0), makeTrack(1)],
      transcript: makeSampleTranscript(3, 'pl'),
      transcribeOverride: async (req) => {
        transcribeSpy(req);
        return {
          jobId: 'job-re',
          progress$: { subscribe: () => () => {} },
          result: Promise.resolve({
            version: 1 as const,
            language: 'en',
            model: req.model,
            durationSec: 1.0,
            createdAt: '2026-01-01T00:00:00Z',
            segments: [
              {
                id: 0,
                start: 0,
                end: 1.0,
                text: 'Fresh English',
                words: [
                  { text: 'Fresh', start: 0, end: 0.5, p: 0.99 },
                  { text: 'English', start: 0.5, end: 1.0, p: 0.99 },
                ],
              },
            ],
          }),
          cancel: async () => {},
        };
      },
    });
    const ctrl = createTextAnimateController(env.ctx);
    // Cached transcript is 'pl'; switching to 'en' must trigger re-transcribe
    ctrl.dispatch({ type: 'setReelsLanguage', language: 'en' });
    const count1 = await ctrl.applyReelsCaptions();
    expect(transcribeSpy).toHaveBeenCalledTimes(1);
    expect(count1).toBe(2);
    expect(ctrl.getState().reelsHasPreviousRun).toBe(true);

    // Replace previous run: removes first run's 2 clips and reuses V2 (index 1)
    const count2 = await ctrl.applyReelsCaptions({ replacePrevious: true });
    expect(env.removeCalls.length).toBe(1);
    expect(env.removeCalls[0]!.clips.length).toBe(2);
    expect(count2).toBe(2);
    expect(env.placedCalls.slice(-2).every((c) => c.trackIndex === 1)).toBe(true);
    env.cleanup();
  });

  it('updates reelsFont when selecting style preset, populates helper fonts datalist, and preserves Generate button on font blur', async () => {
    const env = await createTestToolContext({
      initialTracks: [makeTrack(0), makeTrack(1)],
      helperFonts: [{ family: 'Lato', styles: ['Regular'] }, { family: 'Poppins', styles: ['Bold'] }],
    });
    const ctrl = createTextAnimateController(env.ctx);
    await ctrl.loadSystemFonts();
    expect(ctrl.getState().availableFonts).toContain('Lato');
    expect(ctrl.getState().availableFonts).toContain('Poppins');

    ctrl.dispatch({ type: 'setReelsStyle', styleId: 'clean-white' });
    expect(ctrl.getState().reelsFont).toBe('Inter');

    const root = document.createElement('div');
    document.body.appendChild(root);
    const draw = () => renderTextAnimateView(root, ctrl, env.ctx.i18n);
    const unsub = ctrl.subscribe(draw);
    draw();

    const fontInput = root.querySelector('input[list="tx-reels-font-list"]') as HTMLInputElement;
    const genBtnBefore = root.querySelector('.tx-btn--primary') as HTMLButtonElement;
    expect(fontInput).toBeTruthy();
    expect(root.querySelectorAll('#tx-reels-font-list option').length).toBeGreaterThanOrEqual(2);

    fontInput.value = 'Roboto';
    fontInput.dispatchEvent(new Event('input', { bubbles: true }));
    fontInput.dispatchEvent(new Event('change', { bubbles: true }));

    // Generate button instance must still be the exact same DOM node (not wiped on blur/change)
    expect(root.querySelector('.tx-btn--primary')).toBe(genBtnBefore);
    expect(ctrl.getState().reelsFont).toBe('Roboto');

    unsub();
    root.remove();
    env.cleanup();
  });

  it('shrinks oversized lines to fit safe width and keeps scale-highlight word centers stable', () => {
    const origCreate = document.createElement.bind(document);
    const callsByRun: { fonts: string[]; translates: [number, number][] }[] = [];

    const spy = vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      if (tagName.toLowerCase() !== 'canvas') return origCreate(tagName);
      const run = { fonts: [] as string[], translates: [] as [number, number][] };
      callsByRun.push(run);
      let currentFont = '800 80px "Montserrat"';
      const fakeCtx = {
        get font() {
          return currentFont;
        },
        set font(v: string) {
          currentFont = v;
          run.fonts.push(v);
        },
        clearRect: () => {},
        save: () => {},
        restore: () => {},
        beginPath: () => {},
        moveTo: () => {},
        lineTo: () => {},
        quadraticCurveTo: () => {},
        closePath: () => {},
        fill: () => {},
        translate: (x: number, y: number) => run.translates.push([x, y]),
        scale: () => {},
        strokeText: () => {},
        fillText: () => {},
        measureText: (text: string) => {
          const m = /(\d+)px/.exec(currentFont);
          const sz = m ? Number(m[1]) : 80;
          return { width: text.length * sz * 0.65 };
        },
      };
      return {
        width: 0,
        height: 0,
        getContext: () => fakeCtx,
        toDataURL: () => '',
      } as unknown as HTMLCanvasElement;
    }) as typeof document.createElement);

    try {
      const scaleStyle = {
        ...REELS_STYLE_PRESETS[0]!,
        highlight: { ...REELS_STYLE_PRESETS[0]!.highlight, style: 'scale' as const, scale: 1.2 },
      };
      const styledLines = [
        {
          words: [
            { id: 0, text: 'KONSTANTYNOPOLITAŃCZYKIEWICZÓWNA', start: 0, end: 1, hidden: false, keyword: false },
            { id: 1, text: 'TEST', start: 1, end: 2, hidden: false, keyword: false },
          ],
        },
      ];

      renderCaptionCardPngBytes({
        lines: ['KONSTANTYNOPOLITAŃCZYKIEWICZÓWNA TEST'],
        styledLines,
        activeWordId: 0,
        style: scaleStyle,
        safeArea: 'tiktok',
        fontFamily: 'Montserrat',
        fontSizePx: 80,
        color: '#ffffff',
        width: 1080,
        height: 1920,
      });

      renderCaptionCardPngBytes({
        lines: ['KONSTANTYNOPOLITAŃCZYKIEWICZÓWNA TEST'],
        styledLines,
        activeWordId: 1,
        style: scaleStyle,
        safeArea: 'tiktok',
        fontFamily: 'Montserrat',
        fontSizePx: 80,
        color: '#ffffff',
        width: 1080,
        height: 1920,
      });

      expect(callsByRun.length).toBe(2);
      const run0 = callsByRun[0]!;
      const run1 = callsByRun[1]!;
      const lastFontMatch = /(\d+)px/.exec(run0.fonts[run0.fonts.length - 1] ?? '');
      expect(Number(lastFontMatch?.[1] ?? 999)).toBeLessThan(60);
      expect(run0.translates).toEqual(run1.translates);
    } finally {
      spy.mockRestore();
    }
  });

  it('keeps clear horizontal gap between stroked and scaled-up active words', () => {
    const origCreate = document.createElement.bind(document);
    const drawn: { text: string; centerX: number; scaleX: number; baseWidth: number }[] = [];

    const spy = vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      if (tagName.toLowerCase() !== 'canvas') return origCreate(tagName);
      let currentFont = '800 74px "Montserrat"';
      let curX = 0;
      let curScale = 1;
      const measure = (text: string) => {
        const m = /(\d+)px/.exec(currentFont);
        const sz = m ? Number(m[1]) : 74;
        return { width: text === ' ' ? sz * 0.24 : text.length * sz * 0.58 };
      };
      const fakeCtx = {
        get font() {
          return currentFont;
        },
        set font(v: string) {
          currentFont = v;
        },
        clearRect: () => {},
        save: () => {
          curX = 0;
          curScale = 1;
        },
        restore: () => {},
        beginPath: () => {},
        moveTo: () => {},
        lineTo: () => {},
        quadraticCurveTo: () => {},
        closePath: () => {},
        fill: () => {},
        translate: (x: number) => {
          curX = x;
        },
        scale: (sx: number) => {
          curScale = sx;
        },
        strokeText: () => {},
        fillText: (text: string) => {
          drawn.push({ text, centerX: curX, scaleX: curScale, baseWidth: measure(text).width });
        },
        measureText: measure,
      };
      return {
        width: 0,
        height: 0,
        getContext: () => fakeCtx,
        toDataURL: () => '',
      } as unknown as HTMLCanvasElement;
    }) as typeof document.createElement);

    try {
      const boldPop = REELS_STYLE_PRESETS[0]!; // Bold Pop: scale 1.14, stroke 8px
      renderCaptionCardPngBytes({
        lines: ['Benkart pierdolony'],
        styledLines: [
          {
            words: [
              { id: 0, text: 'Benkart', keyword: false },
              { id: 1, text: 'pierdolony', keyword: false },
            ],
          },
        ],
        activeWordId: 1,
        style: boldPop,
        safeArea: 'tiktok',
        fontFamily: 'Montserrat',
        fontSizePx: 74,
        color: '#ffffff',
        width: 1920,
        height: 1080,
      });

      expect(drawn.length).toBe(2);
      const w0 = drawn[0]!;
      const w1 = drawn[1]!;
      const strokeHalf = (boldPop.stroke?.widthPx ?? 0) / 2;
      const rightEdge0 = w0.centerX + (w0.baseWidth * w0.scaleX) / 2 + strokeHalf;
      const leftEdge1 = w1.centerX - (w1.baseWidth * w1.scaleX) / 2 - strokeHalf;
      expect(leftEdge1 - rightEdge0).toBeGreaterThanOrEqual(16);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('Localized Premiere param lookup & Manual Animations', () => {
  it('resolves Motion, Transform, and Volume params across EN/PL/DE/FR/ES Premiere Pro', () => {
    const plMotion: ComponentInfo = {
      index: 1,
      displayName: 'Ruch',
      matchName: 'AE.ADBE Motion',
      params: [
        { index: 0, displayName: 'Pozycja', timeVarying: false, value: [0.5, 0.5] },
        { index: 1, displayName: 'Skala', timeVarying: false, value: 100 },
        { index: 4, displayName: 'Obrót', timeVarying: false, value: 0 },
        { index: 5, displayName: 'Punkt zakotwiczenia', timeVarying: false, value: [0.5, 0.5] },
      ],
    };
    const deTransform: ComponentInfo = {
      index: 2,
      displayName: 'Transformieren',
      matchName: 'AE.ADBE Geometry2',
      params: [
        { index: 0, displayName: 'Ankerpunkt', timeVarying: false },
        { index: 1, displayName: 'Position', timeVarying: false },
        { index: 2, displayName: 'Skalierungshöhe', timeVarying: false },
        { index: 9, displayName: 'Verschlusswinkel', timeVarying: false },
      ],
    };
    const esVolume: ComponentInfo = {
      index: 0,
      displayName: 'Volumen',
      matchName: 'AE.ADBE AudVolume',
      params: [{ index: 0, displayName: 'Nivel', timeVarying: false }],
    };

    expect(findComponentByEffect([plMotion, deTransform], 'AE.ADBE Motion')?.index).toBe(1);
    expect(findLocalizedParam(plMotion, 'scale')?.index).toBe(1);
    expect(findLocalizedParam(plMotion, 'anchorPoint')?.index).toBe(5);
    expect(findLocalizedParam(deTransform, 'shutterAngle')?.index).toBe(9);
    expect(findLocalizedParam(esVolume, 'level')?.index).toBe(0);
  });

  it('passes real resolveParam + current values, adds missing requiresEffects, guards MOGRT-only recipes, and clears all animated components', async () => {
    // Inverted indices (Opacity at 0, Motion at 1) + Polish localized param names + custom values
    const plComponents: ComponentInfo[] = [
      {
        index: 0,
        displayName: 'Krycie',
        matchName: 'AE.ADBE Opacity',
        params: [{ index: 0, displayName: 'Krycie', timeVarying: true, value: 80 }],
      },
      {
        index: 1,
        displayName: 'Ruch',
        matchName: 'AE.ADBE Motion',
        params: [
          { index: 0, displayName: 'Pozycja', timeVarying: true, value: [0.4, 0.6] },
          { index: 1, displayName: 'Skala', timeVarying: false, value: 120 },
        ],
      },
    ];

    const env = await createTestToolContext({
      initialTracks: [
        makeTrack(0, [
          {
            startTicks: '0',
            endTicks: '254016000000',
            selected: true,
            isMogrt: false,
            components: plComponents,
          },
        ]),
      ],
    });
    const ctrl = createTextAnimateController(env.ctx);

    // 1. Apply move.fade-slide-up -> must resolve Opacity at index 0 (not 1) and Motion at index 1 (not 0), using current [0.4, 0.6] & 80
    ctrl.dispatch({ type: 'setManualCategory', category: 'moves' });
    ctrl.dispatch({ type: 'setManualRecipe', recipeId: 'move.fade-slide-up' });
    const moved = await ctrl.applyManualAnimation(false);
    expect(moved).toBe(1);
    const ops1 = env.paramWriteCalls[0]!;
    const posOp = ops1.find((o) => o.param.matchName === 'AE.ADBE Motion');
    const opOp = ops1.find((o) => o.param.matchName === 'AE.ADBE Opacity');
    expect(posOp?.param.componentIndex).toBe(1);
    expect(opOp?.param.componentIndex).toBe(0);
    if (posOp?.op === 'setKeys') {
      const lastVal = posOp.keys[posOp.keys.length - 1]!.value as number[];
      expect(lastVal[0]).toBeCloseTo(0.4, 3);
      expect(lastVal[1]).toBeCloseTo(0.6, 3);
    }
    if (opOp?.op === 'setKeys') {
      const lastVal = opOp.keys[opOp.keys.length - 1]!.value as number;
      expect(lastVal).toBeCloseTo(80, 3);
    }

    // 2. Apply effects.blur-in -> must call effect.add for AE.ADBE Gaussian Blur 2 and write to the newly added componentIndex 2
    ctrl.dispatch({ type: 'setManualCategory', category: 'effects' });
    ctrl.dispatch({ type: 'setManualRecipe', recipeId: 'effects.blur-in' });
    const blurred = await ctrl.applyManualAnimation(false);
    expect(blurred).toBe(1);
    expect(env.effectAddCalls.length).toBe(1);
    expect(env.effectAddCalls[0]!.effect.matchName).toBe('AE.ADBE Gaussian Blur 2');
    const ops2 = env.paramWriteCalls[1]!;
    const blurOp = ops2.find((o) => o.param.matchName === 'AE.ADBE Gaussian Blur 2');
    expect(blurOp?.param.componentIndex).toBe(2);
    expect(blurOp?.param.paramIndex).toBe(0);

    // 3. Guard MOGRT-only recipe (letters.typewriter) on non-MOGRT clip -> skips and writes nothing
    ctrl.dispatch({ type: 'setManualCategory', category: 'letters' });
    ctrl.dispatch({ type: 'setManualRecipe', recipeId: 'letters.typewriter' });
    const mogrtCount = await ctrl.applyManualAnimation(false);
    expect(mogrtCount).toBe(0);
    expect(env.paramWriteCalls.length).toBe(2);

    // 4. clearTextherAnimations must clear Opacity (0), Motion (1), AND Gaussian Blur (2)
    const cleared = await ctrl.clearTextherAnimations();
    expect(cleared).toBe(1);
    const clearedCompIndices = new Set(env.paramClearCalls[0]!.map((p) => p.componentIndex));
    expect(clearedCompIndices.has(0)).toBe(true);
    expect(clearedCompIndices.has(1)).toBe(true);
    expect(clearedCompIndices.has(2)).toBe(true);
    env.cleanup();
  });
});

describe('Transcribe & Caption Editor safety, virtualization & render', () => {
  function makeLargeCaptionSet(count: number): CaptionSet {
    return createCaptionSet({
      name: 'Test Set',
      projectKey: 'proj',
      sequenceId: 'seq-1',
      language: 'pl',
      createdBy: 'user',
      createdAt: '2026-01-01T00:00:00Z',
      segments: Array.from({ length: count }, (_, i) => ({
        id: `seg-${i}`,
        start: i * 1.0,
        end: i * 1.0 + 0.8,
        text: `Line 1 #${i}\nLine 2 #${i}`,
        words: [],
      })),
    });
  }

  it('never overwrites V1 on raster render, passes sequenceId, and supports SRT caption-track mode', async () => {
    // 1. Refuse to overwrite V1 when only V1 exists and addTracks fails
    const set = makeLargeCaptionSet(3);
    const envBlocked = await createTestToolContext({
      initialTracks: [makeTrack(0, [{ startTicks: '0', endTicks: '7620480000000' }])],
      allowAddTracks: false,
      transcript: null,
    });
    await envBlocked.store.writeJson(`captionsets/${set.id}.json`, set);
    const ctrlBlocked = createTranscribeController(envBlocked.ctx);
    await ctrlBlocked.refreshSets();
    const okBlocked = await ctrlBlocked.saveDraftsAndRender();
    expect(okBlocked).toBe(false);
    expect(envBlocked.placedCalls.length).toBe(0);
    ctrlBlocked.destroy();
    envBlocked.cleanup();

    // 2. Raster render adds V2 when only V1 exists, uses real Canvas PNGs, and passes sequenceId
    const envRaster = await createTestToolContext({
      initialTracks: [makeTrack(0, [{ startTicks: '0', endTicks: '7620480000000' }])],
      allowAddTracks: true,
      transcript: null,
    });
    await envRaster.store.writeJson(`captionsets/${set.id}.json`, set);
    const ctrlRaster = createTranscribeController(envRaster.ctx);
    await ctrlRaster.refreshSets();
    const okRaster = await ctrlRaster.saveDraftsAndRender();
    expect(okRaster).toBe(true);
    expect(envRaster.getAddTracksCalls()).toBe(1);
    expect(envRaster.placedCalls.length).toBe(3);
    expect(envRaster.placedCalls.every((c) => c.trackIndex === 1 && c.sequenceId === 'seq-1')).toBe(true);
    expect(envRaster.importCalls.length).toBe(1);
    ctrlRaster.destroy();
    envRaster.cleanup();

    // 3. SRT render calls captions.createTrackFromSrt when caps.captionsCreate is true
    const envSrt = await createTestToolContext({
      initialTracks: [makeTrack(0)],
      transcript: null,
      capsOverrides: { captionsCreate: true },
    });
    await envSrt.store.writeJson(`captionsets/${set.id}.json`, set);
    const ctrlSrt = createTranscribeController(envSrt.ctx);
    await ctrlSrt.refreshSets();
    ctrlSrt.dispatch({ type: 'setRenderFormat', renderFormat: 'srt' });
    const okSrt = await ctrlSrt.saveDraftsAndRender();
    expect(okSrt).toBe(true);
    expect(envSrt.srtCalls.length).toBe(1);
    expect(envSrt.srtCalls[0]!.format).toBe('subtitle');
    ctrlSrt.destroy();
    envSrt.cleanup();
  });

  it('aborts render and preserves drafts when applyOps fails instead of silently toasting success', async () => {
    const set = makeLargeCaptionSet(2);
    const env = await createTestToolContext({
      initialTracks: [makeTrack(0), makeTrack(1)],
      transcript: null,
    });
    await env.store.writeJson(`captionsets/${set.id}.json`, set);
    const ctrl = createTranscribeController(env.ctx);
    await ctrl.refreshSets();
    // Target a non-existent segmentId so applyOps returns ok: false
    ctrl.setDraftEditInPlace('seg-does-not-exist', 'Broken edit');
    const ok = await ctrl.saveDraftsAndRender();
    expect(ok).toBe(false);
    expect(env.placedCalls.length).toBe(0);
    expect(ctrl.getState().draftEdits['seg-does-not-exist']).toBe('Broken edit');
    ctrl.destroy();
    env.cleanup();
  });

  it('warns on empty EDL, ensures helper ready, and wires abort -> job.cancel()', async () => {
    // Empty EDL warning
    const envEmpty = await createTestToolContext({
      initialTracks: [makeTrack(0)],
      audioEdlClips: [],
      transcript: null,
    });
    const ctrlEmpty = createTranscribeController(envEmpty.ctx);
    const emptyRes = await ctrlEmpty.runTranscribe();
    expect(emptyRes).toBeNull();
    ctrlEmpty.destroy();
    envEmpty.cleanup();

    // Helper auto-start + abort -> job.cancel()
    const startSpy = vi.fn(async () => {});
    const cancelSpy = vi.fn(async () => {});
    const envAbort = await createTestToolContext({
      initialTracks: [makeTrack(0)],
      transcript: null,
      helperInitialState: 'stopped',
      helperStartSpy: startSpy,
      transcribeOverride: async () => ({
        jobId: 'job-cancel',
        progress$: { subscribe: () => () => {} },
        result: new Promise((resolve) => {
          setTimeout(
            () =>
              resolve({
                version: 1 as const,
                language: 'en',
                model: 'fast' as const,
                durationSec: 1,
                createdAt: '2026-01-01T00:00:00Z',
                segments: [],
              }),
            40,
          );
        }),
        cancel: cancelSpy,
      }),
    });
    const ctrlAbort = createTranscribeController(envAbort.ctx);
    const runPromise = ctrlAbort.runTranscribe();
    // Wait a tick for helper.start + helper.transcribe to subscribe to abort signal
    await new Promise((r) => setTimeout(r, 10));
    envAbort.ctx.busy.cancelCurrent();
    const res = await runPromise;
    expect(startSpy).toHaveBeenCalledTimes(1);
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(res).toBeNull();
    ctrlAbort.destroy();
    envAbort.cleanup();
  });

  it('uses virtualized <textarea rows="2"> preserving newlines without 50-segment truncation or blur-click DOM wipe', async () => {
    const bigSet = makeLargeCaptionSet(75);
    const env = await createTestToolContext({
      initialTracks: [makeTrack(0), makeTrack(1)],
      transcript: null,
    });
    await env.store.writeJson(`captionsets/${bigSet.id}.json`, bigSet);
    const ctrl = createTranscribeController(env.ctx);
    await ctrl.refreshSets();

    const root = document.createElement('div');
    document.body.appendChild(root);
    const draw = () => renderTranscribeView(root, ctrl, env.ctx.i18n);
    const unsub = ctrl.subscribe(draw);
    draw();

    const scroller = root.querySelector('.tx-tool-transcribe__segments') as HTMLElement;
    expect(scroller).toBeTruthy();
    expect(scroller.getAttribute('role')).toBe('listbox');
    // Total virtualized height reflects all 75 segments (75 * 68 = 5100px), not capped at 50
    const inner = scroller.firstElementChild as HTMLElement;
    expect(Number.parseInt(inner.style.height, 10)).toBe(75 * 68);

    const ta = root.querySelector('textarea.tx-tool-transcribe__textarea') as HTMLTextAreaElement;
    expect(ta).toBeTruthy();
    expect(Number(ta.rows)).toBe(2);
    expect(ta.value).toContain('\n');

    // Editing textarea and blurring must NOT wipe the Render button DOM node
    const renderBtnBefore = root.querySelectorAll('.tx-btn--primary')[1] as HTMLButtonElement;
    ta.value = 'Edited line 1\nEdited line 2';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.dispatchEvent(new Event('change', { bubbles: true }));
    expect(root.querySelectorAll('.tx-btn--primary')[1]).toBe(renderBtnBefore);
    expect(ctrl.getState().draftEdits['seg-0']).toBe('Edited line 1\nEdited line 2');

    unsub();
    cleanupTranscribeView(root);
    root.remove();
    ctrl.destroy();
    env.cleanup();
  });
});
