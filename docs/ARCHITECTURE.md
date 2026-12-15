# Texther — Architecture

> Status: normative specification. The implementer MUST follow the module boundaries, file paths, interfaces and wire formats in this document. Anything marked **(probe)** depends on Premiere DOM behaviour that has to be confirmed in a real Premiere Pro 25.x session (see §9, Capability Probe), and the code MUST degrade gracefully when the probe says no.

Related specs: [`FEATURES.md`](FEATURES.md) (what each tool does), [`NATIVE_STACK.md`](NATIVE_STACK.md) (C++ internals), [`UI_DESIGN.md`](UI_DESIGN.md) (visual system), [`BUILD_AND_INSTALL.md`](BUILD_AND_INSTALL.md) (toolchains, packaging), [`MCP_INTEGRATION.md`](MCP_INTEGRATION.md) (MCP server for Claude Code and other agents), [`LOCALIZATION.md`](LOCALIZATION.md) (Polish/English), [`../PLAN.md`](../PLAN.md) (phases and review checklist).

---

## 1. Design principles

1. **Pure core, thin edges.** All business logic (segmentation, layout, keyframe math, silence planning, profanity matching, timestamp parsing, scanner analysis, macro execution, …) lives in `src/core/` as **pure TypeScript with no DOM, no CEP, no Node APIs**. Anything that touches Premiere, the filesystem, the helper or the screen is an adapter behind an interface. That is what makes ~85% of Texther testable in Node with Vitest on a machine without Premiere.
2. **One ExtendScript truth.** ExtendScript (`jsx/`) is a *thin, typed RPC surface* over the Premiere DOM. It does no planning: the TS side computes a plan (for example "razor these 37 timestamps on these tracks, then ripple-delete these ranges") and JSX executes it.
3. **Capability-driven degradation.** At startup, JSX runs `TX.caps()`, which feature-detects every risky DOM path (QE DOM, Time Remapping params, caption accessors, `TrackItem.disabled`, `Track.isSolo`, …). The UI turns off or reroutes any feature whose capability is `false` and says why. The app never crashes on an unsupported Premiere build.
4. **Local-only, zero telemetry.** No network calls except user-initiated, hash-verified model and profanity-list downloads to pinned URLs. Nothing else, ever. The helper binds `127.0.0.1` only and requires a per-session token. The optional MCP server (MCP_INTEGRATION) is local stdio plus 127.0.0.1 only. Data an approved AI client reads is sent onward by *that* client, which the user is told explicitly at approval time.
5. **Native is optional at runtime and at build time.** The panel always starts, with or without `TextherHelper`. Features that need the helper show a "Helper not running — Start" affordance. Premiere C++ SDK plugins are accelerators with JSX fallbacks and are never required.
6. **Mocks are first-class.** The browser/Node demo runs the **real JSX bundle** against a TypeScript Premiere DOM mock, plus an in-process mock helper. One code path, one set of behaviours.

---

## 2. Process & component topology

```
┌──────────────────────────── Adobe Premiere Pro 25.x process ─────────────────────────────┐
│                                                                                           │
│  CEP (CEPHtmlEngine, Chromium + Node)                     ExtendScript engine (ES3)       │
│  ┌───────────────────────────────┐   evalScript(JSON)    ┌────────────────────────────┐  │
│  │ com.texther.premiere.panel     │ ────────────────────▶ │ dist/jsx/texther.jsx       │  │
│  │ com.texther.premiere.searchbar │ ◀──────────────────── │  TX.dispatch → handlers    │  │
│  │ com.texther.premiere.animator  │   JSON envelope str   │  app / qe DOM              │  │
│  │ com.texther.premiere.background│                       │  ExternalObject ──┐        │  │
│  └──────┬──────────────▲──────────┘                       └───────────────────┼────────┘  │
│         │ CSEvent bus  │ (com.texther.*)                                      │           │
│         │              │                       TX_ExtendScriptLib (.dll/.framework) ◀┘    │
│         │              │                       TX_ControlSurface (.prm/.bundle) [opt]     │
│         │              │                       TextherImporter   (.prm/.bundle) [opt]     │
└─────────┼──────────────┼─────────────────────────────────────────────────────────────────┘
          │ HTTP/1.1 + WebSocket on 127.0.0.1:<random port>, Bearer token
          ▼              │
┌──────────────────────────────────────────┐        OS
│ TextherHelper (C++20, single instance)   │ ◀── texther:// URI launches (Stream Deck etc.)
│  HTTP/WS server · job scheduler          │ ◀── global hotkeys, LL keyboard hook (Win)
│  whisper.cpp/ggml · Silero VAD           │ ◀── foreground-app watcher
│  miniaudio + MF/AVFoundation decode      │ ◀── clipboard
│  silence/breath · peaks · KLT tracker    │
└──────────────────────────────────────────┘
```

### 2.1 CEP extensions (one bundle `com.texther.premiere`)

| Extension ID | Type | Visible | Entry | Responsibility |
|---|---|---|---|---|
| `com.texther.premiere.panel` | `Panel` | yes (Window ▸ Extensions ▸ Texther) | `panel/index.html` | Main UI: tab bar, split view, all tools |
| `com.texther.premiere.searchbar` | `Modeless` | on hotkey | `searchbar/index.html` | Command palette popup (560×420, no chrome) |
| `com.texther.premiere.animator` | `Modeless` | on demand | `animator/index.html` | 4-tab Ease / Ramp / Anchor / Transfer window |
| `com.texther.premiere.background` | `Custom` | never (`AutoVisible=false`) | `background/index.html` | Starts on `applicationActivate`. Owns the helper lifecycle and the single WS connection, routes hotkeys, deep links and paste requests, runs the Timer heartbeat while the panel is closed, and **executes MCP tool calls** (registers the MCP registry with the daemon, handles `mcp.request`; MCP_INTEGRATION §2) |

**Inter-extension bus:** `CSInterface.dispatchEvent(new CSEvent(type, "APPLICATION", appId, extId))` with `data` = JSON string. Every event type is prefixed `com.texther.`. A thin typed wrapper `src/bridge/cep/event-bus.ts` exposes `bus.emit<T extends BusEventType>(type, payload)` and `bus.on(type, handler)`. Bus event types (exhaustive for v1):

```ts
// src/bridge/bus-events.ts
export interface BusEvents {
  'com.texther.helper.status': HelperStatus;               // background → all
  'com.texther.helper.event': HelperEvent;                 // background re-broadcasts WS events
  'com.texther.searchbar.open': { query?: string };        // background → searchbar
  'com.texther.command.run': { commandId: string; args?: Record<string, unknown>; source: CommandSource };
  'com.texther.macro.run': { macroId: string; source: CommandSource };
  'com.texther.animator.open': { tab: AnimatorTab };
  'com.texther.settings.changed': { keys: string[] };      // any → all (re-read store)
  'com.texther.library.changed': { scope: 'favorites' | 'user' };
  'com.texther.busy': BusyState;                           // job owners → panel shell
  'com.texther.toast': ToastSpec;                          // any → panel (or background queues)
}
```

**Helper ownership rule:** only the background extension opens the helper WebSocket. Other extensions make HTTP calls directly (stateless, token read from `session.json`) and receive events through `com.texther.helper.event`. If the background extension is not running (unexpected), the panel falls back to opening its own WS (`HelperClient.ensureEvents()`).

### 2.2 Layers inside the CEP JavaScript

```
src/
  core/        pure TS logic (no DOM / CEP / Node). Imported by everything.
  bridge/      HostApi + HelperApi contracts, CEP adapters, mocks, storage adapters
  panel/       DOM UI: shell, components, modules (one folder per tool)
  searchbar/   popup entry (re-uses panel/components + core/search)
  animator/    animator window entry (re-uses panel/modules/animator)
  background/  background entry (helper lifecycle, router)
  demo/        browser demo entry (mock bridge + Mock Premiere inspector)
```

Import rules (enforced by ESLint `no-restricted-imports` plus `tests/arch/boundaries.test.ts`, which greps import statements):

| From \ may import | core | bridge | panel | Node / CEP globals |
|---|---|---|---|---|
| `core/` | ✔ | ✘ | ✘ | ✘ |
| `bridge/` | ✔ | ✔ | ✘ | ✔ (only in `bridge/cep/**` and `bridge/node/**`) |
| `panel/`, `searchbar/`, `animator/`, `background/`, `demo/` | ✔ | ✔ (via `bridge/index.ts` factory and types only) | ✔ | ✘ |

---

## 3. CEP ⇄ ExtendScript protocol

### 3.1 Transport

* The panel calls `csInterface.evalScript(script, callback)` with `script = 'TX.dispatch(' + JSON.stringify(requestJson) + ')'`, where `requestJson` is itself a JSON **string**. Double encoding avoids every quoting problem.
* `TX.dispatch(str)` (in `jsx/src/99_dispatch.jsx`) parses the request with `JSON.parse` (json2), routes it by `method`, wraps everything in `try/catch`, and **always returns a JSON string**.
* `"EvalScript error."` (a raw ExtendScript failure) is mapped to `HostError{code:'JSX_EVAL'}`.

```ts
// src/bridge/host-protocol.ts
export interface HostRequest<P = unknown> { id: string; method: HostMethod; params: P; v: 1 }
export type HostResponse<R = unknown> =
  | { id: string; ok: true; data: R; ms: number }
  | { id: string; ok: false; error: HostErrorPayload; ms: number };
export interface HostErrorPayload {
  code: 'NO_PROJECT' | 'NO_SEQUENCE' | 'NOT_FOUND' | 'BAD_PARAMS' | 'UNSUPPORTED'
      | 'QE_UNAVAILABLE' | 'DOM_ERROR' | 'JSX_EVAL' | 'TIMEOUT' | 'CANCELLED';
  message: string;
  detail?: string;      // e.g. ExtendScript error line / fileName
}
```

* **Serialisation:** CEP can run several `evalScript` calls at once, but ExtendScript runs them one at a time. `CepHost` keeps a **FIFO queue with concurrency 1**, so `ms` timings stay meaningful and long batches cannot interleave with UI calls. Each call gets a timeout (default 30 s, configurable per call). On timeout the call rejects with `TIMEOUT`. Its JSX keeps running, but the queue moves on.
* **Batching & cancellation for heavy writes:** ExtendScript blocks Premiere's UI thread. Any operation over about 50 DOM writes (keyframes, razors, imports) is **chunked on the TS side** by `src/bridge/batch.ts`:

```ts
export async function runBatched<T>(ops: T[], chunk: number, exec: (slice: T[]) => Promise<void>,
  opts: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void }): Promise<void>;
```

Default chunk sizes: keyframes 200 ops, razors 40, imports 20. Cancellation is checked between chunks. A cancelled job reports which ops were applied, so callers can offer Undo (see §7.5).

### 3.2 Time representation

* **On the wire: ticks as decimal strings** (`"254016000000"` = 1 s). Premiere ticks per second = `254016000000`.
* `src/core/time/ticks.ts` converts with `bigint`: `ticksToSeconds`, `secondsToTicks` (rounded to the nearest frame when a `FrameRate` is given), `framesToTicks`, `ticksToTimecode(ticks, rate, dropFrame)`, `parseTimecode`.
* `FrameRate = { ticksPerFrame: bigint; fps: number; dropFrame: boolean }`, built from `sequence.timebase` (ticks per frame string) plus the video display format.
* DSP and STT use **float seconds relative to sequence time zero**. Conversion to ticks happens only at the bridge boundary and always snaps to frames for video edits. Audio-only edits may snap to audio samples (`audioSnap: 'frame' | 'sample'`, default `frame`).

### 3.3 Object references

```ts
export interface SequenceRef { sequenceId: string }          // sequence.sequenceID
export interface ClipRef {
  sequenceId: string;
  trackType: 'video' | 'audio';
  trackIndex: number;            // 0 = V1 / A1
  clipIndex: number;             // index in track.clips at snapshot time
  nodeId: string;                // trackItem.nodeId — authoritative; index is a hint
}
export interface ComponentRef extends ClipRef { componentIndex: number; matchName: string }
export interface ParamRef extends ComponentRef { paramIndex: number; displayName: string }
export interface ProjectItemRef { nodeId: string; treePath: string }
```

JSX resolves a `ClipRef` by trying `track.clips[clipIndex].nodeId === nodeId` first, then scanning the track, then all tracks. If nothing matches it returns `NOT_FOUND`.

### 3.4 `HostApi` (normative TypeScript contract)

All methods return `Promise<T>` and reject with `HostError` (`src/bridge/errors.ts`, `class HostError extends Error { code; detail }`). Each method maps 1:1 to the JSX handler with the same dotted name.

```ts
// src/bridge/host-api.ts
export interface HostApi {
  // ── environment ───────────────────────────────────────────────
  'app.caps'(): Promise<HostCapabilities>;
  'app.info'(): Promise<{ version: string; build: string; os: 'win' | 'mac'; locale: string; pid?: number }>;

  // ── project ───────────────────────────────────────────────────
  'project.info'(): Promise<ProjectInfo | null>;                  // null = no project open
  'project.importFiles'(p: { paths: string[]; binPath?: string; asNumberedStills?: boolean }): Promise<ProjectItemRef[]>;
  'project.ensureBin'(p: { path: string }): Promise<ProjectItemRef>;   // "Texther/Pastes" style paths
  'project.findItems'(p: { mediaPath?: string; name?: string }): Promise<ProjectItemInfo[]>;
  'project.listSequences'(): Promise<SequenceSummary[]>;
  'project.itemUsage'(p: { nodeIds: string[] }): Promise<Record<string, { sequenceId: string; count: number }[]>>;
  'project.save'(): Promise<void>;

  // ── sequence ──────────────────────────────────────────────────
  'sequence.active'(): Promise<SequenceSummary | null>;
  'sequence.snapshot'(p: SnapshotOptions): Promise<SequenceSnapshot>;
  'sequence.clone'(p: { sequenceId: string; nameSuffix: string }): Promise<SequenceSummary>;
  'sequence.open'(p: { sequenceId: string }): Promise<void>;
  'sequence.playhead.get'(): Promise<string>;                     // ticks
  'sequence.playhead.set'(p: { ticks: string }): Promise<void>;
  'sequence.inOut.get'(): Promise<{ in: string; out: string; isSet: boolean }>;
  'sequence.exportFramePng'(p: { ticks: string; path: string }): Promise<{ path: string; width: number; height: number }>; // QE
  'sequence.addTracks'(p: { video: number; audio: number }): Promise<void>;   // QE
  'sequence.selection'(): Promise<ClipRef[]>;
  'sequence.setSelection'(p: { clips: ClipRef[] }): Promise<void>;

  // ── tracks & clips ────────────────────────────────────────────
  'track.setMute'(p: { trackType: 'video' | 'audio'; trackIndex: number; muted: boolean }): Promise<void>;
  'track.lockState'(): Promise<{ video: boolean[]; audio: boolean[] }>;
  'clip.place'(p: { itemNodeId: string; trackType: 'video' | 'audio'; trackIndex: number; startTicks: string;
                    mode: 'overwrite' | 'insert'; durationTicks?: string }): Promise<ClipRef>;
  'clip.razor'(p: { cuts: { trackType: 'video' | 'audio'; trackIndex: number; ticks: string[] }[] }): Promise<{ applied: number }>; // QE
  'clip.removeRanges'(p: { sequenceId: string; ranges: { startTicks: string; endTicks: string }[];
                          tracks: 'all' | { video: number[]; audio: number[] }; ripple: boolean }): Promise<{ removed: number }>;
  'clip.setDisabled'(p: { clips: ClipRef[]; disabled: boolean }): Promise<void>;
  'clip.setProps'(p: { clip: ClipRef; name?: string; startTicks?: string; endTicks?: string; inTicks?: string; outTicks?: string }): Promise<void>;
  'clip.remove'(p: { clips: ClipRef[]; ripple: boolean }): Promise<void>;

  // ── components, effects, keyframes ────────────────────────────
  'clip.components'(p: { clip: ClipRef; withValues: boolean }): Promise<ComponentInfo[]>;
  'effect.list'(p: { kind: 'video' | 'audio' | 'videoTransition' | 'audioTransition' }): Promise<EffectDescriptor[]>; // QE
  'effect.add'(p: { clips: ClipRef[]; effect: EffectDescriptor }): Promise<ComponentRef[]>;                          // QE
  'transition.add'(p: { clip: ClipRef; transition: EffectDescriptor; at: 'start' | 'end' | 'both'; durationTicks: string }): Promise<void>;
  'param.read'(p: { params: ParamRef[] }): Promise<ParamState[]>;
  'param.write'(p: { ops: ParamWriteOp[] }): Promise<{ applied: number }>;   // batched by TS
  'param.clearKeys'(p: { params: ParamRef[]; rangeTicks?: [string, string] }): Promise<void>;

  // ── markers ───────────────────────────────────────────────────
  'marker.list'(p: { sequenceId: string }): Promise<MarkerInfo[]>;
  'marker.upsert'(p: { sequenceId: string; markers: MarkerWrite[] }): Promise<MarkerInfo[]>;
  'marker.remove'(p: { sequenceId: string; guids: string[] }): Promise<void>;

  // ── captions & graphics ───────────────────────────────────────
  'captions.createTrackFromSrt'(p: { srtPath: string; startTicks: string; format: 'subtitle' }): Promise<{ trackIndex: number }>;
  'captions.read'(p: { sequenceId: string; trackIndex?: number }): Promise<CaptionItem[] | null>;  // (probe) null when unsupported
  'mogrt.import'(p: { path: string; startTicks: string; videoTrack: number; audioTrack: number; durationTicks?: string }): Promise<ClipRef>;
  'mogrt.params'(p: { clip: ClipRef }): Promise<MogrtParam[]>;
  'mogrt.setParams'(p: { clip: ClipRef; values: { name: string; value: MogrtValue; atTicks?: string }[] }): Promise<void>;

  // ── audio planning ────────────────────────────────────────────
  'audio.edl'(p: { sequenceId: string; range: TimeRange; tracks: number[] | 'unmuted' }): Promise<AudioEdl>;
  'audio.exportMix'(p: { range: TimeRange; presetPath: string; outPath: string; tracks: number[] }): Promise<{ path: string }>; // fallback path

  // ── time remapping (probe) ────────────────────────────────────
  'timeRemap.read'(p: { clip: ClipRef }): Promise<TimeRemapState | null>;
  'timeRemap.write'(p: { clip: ClipRef; keys: TimeRemapKey[]; replaceRange?: [string, string] }): Promise<void>;

  // ── native accelerators (optional) ────────────────────────────
  'native.status'(): Promise<{ extendScriptLib: boolean; importer: boolean }>;   // ExternalObject loaded? .txsynth importable?
  // Control-surface commands are NOT routed through JSX: see HelperApi.controlSurface() (§4.7, NATIVE_STACK §8.3).
}

export type HostMethod = keyof HostApi;
/** Ergonomic caller: host.call('sequence.snapshot', {...}) */
export interface HostClient { call<M extends HostMethod>(m: M, ...p: Parameters<HostApi[M]>): ReturnType<HostApi[M]> }
```

Supporting types (all in `src/bridge/host-types.ts`):

```ts
export interface HostCapabilities {
  premiereVersion: string;
  qe: boolean;                         // app.enableQE() works and qe.project exists
  exportFramePng: boolean;
  razor: boolean;
  trackItemDisabled: boolean;          // TrackItem.disabled writable
  trackIsSolo: boolean;                // Track.isSolo exists
  captionsCreate: boolean;             // Sequence.createCaptionTrack exists
  captionsRead: boolean;               // caption text accessor found
  mogrtImport: boolean;
  timeRemap: 'keys' | 'readonly' | 'none';
  interpolationTypes: boolean;         // ComponentParam.setInterpolationTypeAtKey
  bezierHandles: false;                // never available via ExtendScript — documented constant
  effectMatchNames: boolean;           // Component.matchName populated
  externalObject: boolean;             // TX_ExtendScriptLib loaded
  probedAt: string;                    // ISO time
}

export interface SequenceSnapshot {
  sequence: SequenceSummary & { frameRate: FrameRateWire; width: number; height: number;
                                pixelAspect: number; audioSampleRate: number; zeroPointTicks: string; endTicks: string };
  videoTracks: TrackSnapshot[];
  audioTracks: TrackSnapshot[];
  markers?: MarkerInfo[];
  playheadTicks: string;
  inOut: { in: string; out: string; isSet: boolean };
}
export interface TrackSnapshot { index: number; name: string; muted: boolean; locked: boolean; solo?: boolean; clips: ClipSnapshot[] }
export interface ClipSnapshot {
  ref: ClipRef; name: string; startTicks: string; endTicks: string; inTicks: string; outTicks: string;
  speed: number; reversed: boolean; disabled: boolean; selected: boolean;
  mediaPath: string | null; projectItemNodeId: string | null; isSequence: boolean; nestedSequenceId?: string;
  isMogrt: boolean; isAdjustmentLayer: boolean; offline: boolean; mediaType: 'video' | 'audio' | 'image' | 'graphic' | 'sequence' | 'other';
  components?: ComponentInfo[];         // only if SnapshotOptions.components
}
export interface SnapshotOptions { sequenceId?: string; components?: boolean | string[] /* matchNames */; markers?: boolean; nests?: 'none' | 'shallow' | 'deep' }
export interface ComponentInfo { index: number; displayName: string; matchName: string; params: ParamInfo[] }
export interface ParamInfo { index: number; displayName: string; timeVarying: boolean; value?: ParamValue; keys?: KeyframeWire[] }
export type ParamValue = number | boolean | string | number[];     // point = [x, y] normalised 0..1 for Motion.Position
export interface KeyframeWire { ticks: string; value: ParamValue; interp?: InterpType }
export type InterpType = 'linear' | 'hold' | 'bezier' | 'time' | 'timeTransitionStart' | 'timeTransitionEnd';
export type ParamWriteOp =
  | { op: 'setStatic'; param: ParamRef; value: ParamValue }
  | { op: 'setKeys'; param: ParamRef; keys: KeyframeWire[]; clearRange?: [string, string] }
  | { op: 'setTimeVarying'; param: ParamRef; on: boolean };
export interface AudioEdl {
  sampleRate: number; range: TimeRange;
  clips: { mediaPath: string; srcInSec: number; srcOutSec: number; timelineStartSec: number; timelineEndSec: number;
           speed: number; gainDb: number; trackIndex: number; channel: 'mix' | 'left' | 'right' }[];
  unsupported: { mediaPath: string; reason: string }[];       // e.g. nested sequences flattened? see FEATURES Transcribe
}
export interface TimeRange { startTicks: string; endTicks: string }
```

Interp type mapping in JSX (`14_keyframes.jsx`): `linear=0, hold=4, bezier=5, time=6, timeTransitionStart=7, timeTransitionEnd=8` **(probe: verify the constants; the probe records what each integer produces)**.

### 3.5 JSX source layout & rules

```
jsx/
  vendor/json2.js                 (public domain, unmodified)
  src/00_prelude.jsx              TX namespace, TX.VERSION, polyfills (Array.prototype.indexOf etc. — guarded)
  src/01_util.jsx                 TX.ok/TX.fail envelopes, ticks math on strings (no float), TX.log
  src/02_resolve.jsx              resolve sequence/track/clip/component/param refs
  src/03_caps.jsx                 TX.caps() feature detection (never throws)
  src/10_project.jsx              project.*
  src/11_sequence.jsx             sequence.*
  src/12_tracks.jsx               track.*
  src/13_clips.jsx                clip.* (razor/removeRanges use QE)
  src/14_keyframes.jsx            param.*
  src/15_markers.jsx              marker.*
  src/16_captions.jsx             captions.*
  src/17_mogrt.jsx                mogrt.*
  src/18_effects.jsx              effect.*, transition.* (QE)
  src/19_audio.jsx                audio.edl, audio.exportMix
  src/20_timeremap.jsx            timeRemap.*
  src/21_native.jsx               ExternalObject loading, native.*
  src/90_probe.jsx                TX.probeReport() — verbose dump for docs/DOM_PROBE_RESULTS.md
  src/99_dispatch.jsx             TX.handlers table + TX.dispatch
```

* `scripts/build-jsx.mjs` concatenates `vendor/json2.js` + `src/*.jsx` in lexical order into `dist/cep/jsx/texther.jsx`. It wraps the result in `if (typeof TX === 'undefined') { … }` so reloads are idempotent and adds a banner with the version and git SHA.
* `scripts/check-es3.mjs` parses every `jsx/src/*.jsx` **and** the bundle with `acorn` (`ecmaVersion: 3`, `allowReserved: false`). It also rejects the regexes `/\bconst\b|\blet\b|=>|`/`, getters/setters, trailing commas in array/object literals, and `Array.prototype.forEach|map|filter` calls without a guarded polyfill. Wired into `npm run lint`.
* Handlers have the signature `function (params) { return data; }` and throw `TX.err(code, message)` for expected failures. Only `TX.dispatch` builds envelopes.
* Every handler that mutates mute/solo/selection/playhead state **restores it in `finally`**.

---

## 4. TextherHelper IPC protocol

### 4.1 Discovery, launch, lifetime

1. Background extension computes `helperPath` (`<extRoot>/bin/win-x64/TextherHelper.exe` or `<extRoot>/bin/macos/TextherHelper.app/Contents/MacOS/TextherHelper`; the setting `helper.customPath` overrides).
2. It reads `<dataDir>/run/session.json` (see §6). If the file exists and `GET /v1/health` with that token returns 200 and a matching `protocol`, it re-uses that daemon.
3. Otherwise it spawns `TextherHelper serve --parent-pid <cepPid> --data-dir <dataDir> --log-level info` with Node `child_process.spawn` (`detached: false`, `windowsHide: true`). The helper picks a free port (`bind 127.0.0.1:0`), generates the token, writes `session.json` atomically and prints one line `TEXTHER_READY {"port":…}` to stdout. The launcher waits ≤ 10 s for that line.
4. **Lifetime:** the helper exits when (a) the parent PID dies (polled every 2 s; `OpenProcess`+`WaitForSingleObject` on Windows, `kqueue EVFILT_PROC NOTE_EXIT` on macOS), unless `--resident` was passed (Timer "track even when Premiere is closed", off by default); or (b) `POST /v1/shutdown` is received.
5. **Single instance:** a named mutex `Local\TextherHelper-<user-sid>` on Windows; on macOS, an `flock` on `<dataDir>/run/helper.lock`. A second `serve` exits with code 3 after verifying the first instance is healthy.
6. **URI launches:** `TextherHelper uri "texther://…"` (Windows registry handler) reads `session.json`, `POST`s `/v1/deeplink` to the running daemon, and exits 0. If none is running, it exits 4 after logging. On macOS the `.app` receives `kAEGetURL` directly (LaunchServices keeps one instance) and handles it in-process.

### 4.2 Security

* Bind `127.0.0.1` only (never `0.0.0.0` or `::`).
* **Token:** 32 random bytes from `BCryptGenRandom` or `SecRandomCopyBytes`, hex-encoded (64 chars), regenerated on every daemon start.
* `session.json` permissions: Windows uses an owner-only DACL (`SetNamedSecurityInfoW`, protected, only the current user SID with full control); macOS uses `chmod 0600` on the file and `0700` on `run/`.
* HTTP requests MUST carry `Authorization: Bearer <token>`. The comparison is constant-time. Missing or invalid → `401`, with no body detail.
* WebSocket auth: `Sec-WebSocket-Protocol: texther.v1, auth.<token>`. The server echoes only `texther.v1`. Token in a query string is **not** accepted.
* **Host header** must be exactly `127.0.0.1:<port>` or `localhost:<port>`; anything else → `421` (DNS-rebinding defence).
* **Origin:** requests with an `Origin` header are rejected (`403`) unless it is `file://` or `null` (CEP pages). Node `http` requests from CEP send no Origin.
* Max request body 8 MiB (JSON). Paths inside payloads must be absolute; the helper normalises them and refuses `\\?\` device paths and UNC paths unless `allowUnc` is on in settings.
* No endpoint executes arbitrary commands. `/v1/input/keystroke` is limited to accelerator strings that parse under the grammar in §4.6, rate-limited to 20/s, and only acts while an Adobe app is foreground.

### 4.3 HTTP conventions

* Base: `http://127.0.0.1:<port>/v1/…`, JSON UTF-8, `Content-Type: application/json`.
* Success → `200` with a JSON body. Job creation → `202 {"jobId":"j_…"}`.
* Error → 4xx/5xx `{"error":{"code":"…","message":"…","details":{…}}}` with codes: `UNAUTHORIZED, FORBIDDEN, BAD_REQUEST, NOT_FOUND, MODEL_MISSING, DECODE_FAILED, UNSUPPORTED, BUSY, CANCELLED, PERMISSION_REQUIRED, INTERNAL`.
* Protocol version: `GET /v1/health` returns `protocol: 1`. The panel refuses to talk to a helper whose protocol is not 1 and shows "Helper version mismatch — reinstall".

### 4.4 Endpoints (v1, exhaustive)

| Method & path | Request | Response | Notes |
|---|---|---|---|
| `GET /v1/health` | – | `HealthInfo` | Unauthenticated variant `GET /v1/ping` → `{"ok":true}` only |
| `POST /v1/shutdown` | – | `{}` | |
| `GET /v1/models` | – | `ModelInfo[]` | Scans `<modelsDir>` against `models/manifest.json` |
| `POST /v1/models/download` | `{ id: ModelId }` | `202 {jobId}` | Only network call in the product; pinned URL + SHA-256 |
| `POST /v1/models/import` | `{ id: ModelId, path: string }` | `ModelInfo` | Copies a user-supplied file and verifies the hash (warns if unknown) |
| `DELETE /v1/models/{id}` | – | `{}` | |
| `POST /v1/media/probe` | `{ path }` | `MediaProbe` | Duration, streams, decodable-by (mf/avf/miniaudio) |
| `POST /v1/media/frame` | `{ path, timeSec, maxWidth?, outPath }` | `{ path, width, height }` | Source-media frame (not timeline) |
| `POST /v1/jobs/transcribe` | `TranscribeRequest` | `202 {jobId}` | Result: `TranscriptJson` (FEATURES §T2) |
| `POST /v1/jobs/silence` | `SilenceRequest` | `202` | Result: `SilenceResult` |
| `POST /v1/jobs/peaks` | `{ audio: AudioSource, pointsPerSecond: number }` | `202` | Result: `{ peaks: number[] /*0..1*/, rms: number[] }` |
| `POST /v1/jobs/track` | `TrackRequest` | `202` | Result: `TrackResult` |
| `POST /v1/jobs/render-audio` | `{ audio: AudioSource, outPath, sampleRate, channels }` | `202` | WAV writer (debug + censor preview) |
| `POST /v1/jobs/analyze-image` | `{ path, op: 'alphaBounds' \| 'histogram' \| 'bannerDetect' }` | `202` | Used by Anchor (visible content) and Scanner |
| `GET /v1/jobs/{id}` | – | `JobStatus` | |
| `GET /v1/jobs/{id}/result` | – | job-specific JSON | `409` if not done |
| `POST /v1/jobs/{id}/cancel` | – | `{}` | Idempotent |
| `GET /v1/clipboard/state` | – | `{ hasImage, formats: string[], width?, height? }` | |
| `POST /v1/clipboard/image` | `{ dir, basename }` | `{ path, width, height }` / `404 NOT_FOUND` | PNG, never overwrites (appends `-2`, `-3`…) |
| `PUT /v1/hotkeys` | `{ bindings: HotkeyBinding[] }` | `{ registered: string[], failed: {id, reason}[] }` | Replaces the whole set |
| `PUT /v1/smart-paste` | `{ enabled: boolean, accelerator: 'Ctrl+V' \| 'Ctrl+Cmd+V' }` | `{ active }` | |
| `GET /v1/focus` | – | `FocusInfo` | |
| `GET /v1/fonts` | – | `{ families: { family: string; styles: string[] }[] }` | DirectWrite system font collection / CoreText `CTFontManagerCopyAvailableFontFamilyNames`; cached 10 min |
| `POST /v1/input/keystroke` | `{ accelerator: string }` | `{}` / `PERMISSION_REQUIRED` | |
| `GET /v1/permissions` | – | `{ accessibility: 'granted' \| 'denied' \| 'not-required' }` | |
| `POST /v1/permissions/accessibility/prompt` | – | `{}` | macOS `AXIsProcessTrustedWithOptions(prompt)` |
| `POST /v1/uri/register` | – | `{ registered: boolean }` | Windows writes HKCU keys; macOS is a no-op (Info.plist) |
| `POST /v1/deeplink` | `{ url }` | `{}` | Used by the `uri` sub-command; re-emitted as WS `deeplink` |
| `POST /v1/cs/request` | `{ op: 'command' \| 'play' \| 'stop' \| 'list', commandId? }` | `{ executed: boolean, commands?: string[] }` / `UNSUPPORTED` | Waits ≤ 3 s for TX_ControlSurface (NATIVE_STACK §8.3) |
| `GET /v1/cs/status` | – | `{ connected: boolean, commands: string[] }` | |
| `GET /v1/cs/poll?wait=25` | – | `{ requests: CsRequest[] }` | Long-poll, **used only by the TX_ControlSurface plug-in** |
| `POST /v1/cs/result` | `{ reqId, ok, error?, commands? }` | `{}` | Plug-in → helper |
| `PUT /v1/mcp/registry` · `GET /v1/mcp/registry` | `McpRegistry` | `{}` / `McpRegistry` | Background registers MCP tools/resources/prompts; the relay reads them (MCP_INTEGRATION §3.2) |
| `POST /v1/mcp/call` | `{ callId, client, tool, arguments, waitTimeoutSec }` | `{ result }` / `{ error }` | Relay → daemon → WS `mcp.request` → background; held open until `/v1/mcp/response` |
| `POST /v1/mcp/response` · `POST /v1/mcp/progress` · `POST /v1/mcp/cancel` | see MCP_INTEGRATION §3.2 | `{}` | |
| `GET /v1/mcp/resource?uri=` | – | `{ contents }` | Proxied `resources/read` |
| `GET /v1/events` (WS upgrade) | – | stream of `HelperEvent` | |

### 4.5 Payload types (normative; mirrored in `src/bridge/helper-types.ts` and `native/helper/src/api/types.hpp`)

```ts
export interface HealthInfo {
  name: 'TextherHelper'; version: string; protocol: 1; pid: number; startedAt: string;
  platform: 'win-x64' | 'macos-arm64' | 'macos-x64';
  backends: { cpu: true; vulkan: boolean; metal: boolean; accelerate: boolean };
  gpus: { name: string; backend: 'vulkan' | 'metal'; vramMB?: number }[];
  whisper: { version: string }; resident: boolean;
}
export type ModelId = 'whisper-large-v3-turbo-q5_0' | 'whisper-large-v3-q5_0' | 'silero-vad-v5.1.2';
export interface ModelInfo { id: ModelId; file: string; sizeBytes: number; present: boolean; verified: boolean | 'unknown-hash'; path?: string }

export type AudioSource =
  | { kind: 'file'; path: string; startSec?: number; endSec?: number; stream?: number }
  | { kind: 'edl'; edl: AudioEdl };                       // mixdown done natively (mono, 16 kHz for STT)

export interface TranscribeRequest {
  audio: AudioSource;
  model: 'fast' | 'precise';                              // turbo | large-v3
  language: 'auto' | string;                              // ISO-639-1 whisper code
  task: 'transcribe' | 'translate';
  vad: { enabled: boolean; threshold: number /*0.5*/; minSpeechMs: number /*250*/; minSilenceMs: number /*100*/; speechPadMs: number /*30*/ };
  wordTimestamps: true;
  initialPrompt?: string;                                  // glossary bias (from Replace-words "to" values)
  device: 'auto' | 'cpu' | 'gpu';
  threads?: number;                                        // default: physical cores − 1
  beamSize?: number;                                       // default 5 precise, 1 fast (greedy best_of 5)
  emitPartial: boolean;                                    // job.partial events with segments
}
export interface SilenceRequest {
  audio: AudioSource;
  thresholdDb: number | 'auto';                            // auto = adaptive noise-floor rule, NATIVE_STACK §5.3
  minSilenceMs: number; hopMs: 10;
  detectBreaths: boolean; breathMinMs: 120; breathMaxMs: 800;
  useVad: boolean;
}
export interface SilenceResult {
  durationSec: number; noiseFloorDb: number; thresholdDb: number;
  ranges: { startSec: number; endSec: number; kind: 'silence' | 'breath'; meanDb: number; confidence: number }[];
  envelope: { hopMs: number; db: number[] };               // for the preview waveform (max 20k points, decimated)
}
export interface TrackRequest {
  video: { kind: 'file'; path: string; stream?: number } | { kind: 'pngSequence'; dir: string; pattern: string; fps: number };
  startSec: number; endSec: number; fps: number;           // source-media time
  direction: 'forward' | 'backward' | 'both';
  mode: 'point' | 'planar' | 'stabilize';
  roi: { x: number; y: number; w: number; h: number };     // normalised 0..1 in the first frame
  quad?: [number, number][];                               // 4 corners normalised (planar)
  params: { maxFeatures: number /*200*/; winSize: number /*21*/; pyramidLevels: number /*4*/;
            fbErrorPx: number /*1.0*/; ransacPx: number /*2.0*/; analysisWidth: number /*960*/ };
}
export interface TrackResult {
  fps: number; frames: { frame: number; timeSec: number; ok: boolean; confidence: number;
    point?: [number, number];                                // normalised
    quad?: [number, number][];                               // normalised corners
    similarity?: { tx: number; ty: number; rot: number; scale: number };   // stabilize (frame-to-reference)
    homography?: number[] /* 9, row-major, normalised coords */ }[];
  lostAtFrame?: number;
}
export interface HotkeyBinding { id: string; accelerator: string; scope: 'adobe-foreground' | 'premiere-foreground' | 'global' }
export interface FocusInfo { app: AdobeAppId | 'other'; processName: string; pid: number; title?: string; since: string;
  idleSec: number }                                         // seconds since last user input (GetLastInputInfo / CGEventSource)
export type AdobeAppId = 'premiere' | 'aftereffects' | 'photoshop' | 'illustrator' | 'audition' | 'mediaencoder';

export interface JobStatus { jobId: string; kind: string; state: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  progress: number; stage?: string; etaMs?: number; error?: { code: string; message: string } }

export type HelperEvent =
  | { type: 'hello'; health: HealthInfo }
  | { type: 'job.progress'; jobId: string; progress: number; stage: string; etaMs?: number }
  | { type: 'job.partial'; jobId: string; segments: TranscriptSegmentWire[] }
  | { type: 'job.done'; jobId: string }
  | { type: 'job.failed'; jobId: string; error: { code: string; message: string } }
  | { type: 'job.cancelled'; jobId: string }
  | { type: 'hotkey'; id: string }
  | { type: 'deeplink'; url: string }
  | { type: 'focus.changed'; focus: FocusInfo }
  | { type: 'paste.request'; accelerator: string }          // smart paste intercepted
  | { type: 'log'; level: 'warn' | 'error'; message: string }
  | { type: 'mcp.request'; callId: string; client: { name: string; version?: string }; tool: string; arguments: unknown }
  | { type: 'mcp.cancel'; callId: string }
  | { type: 'mcp.progress'; callId: string; progress: number; total?: number; message?: string }   // to relays only
  | { type: 'mcp.registryChanged'; registryVersion: number };                                     // to relays only
```

**Streaming & cancellation:** progress events are throttled to ≤ 10/s per job. `job.partial` fires after every decoded whisper segment, via `new_segment_callback`. Cancellation sets an atomic flag that is checked by whisper's `abort_callback`, the decoder loop and the tracker per frame. The job finishes in `cancelled` within ≤ 500 ms (acceptance criterion). Results stay retrievable for 10 minutes after `done` (LRU, max 16 results), then `GET …/result` returns `404`.

**Scheduler:** two queues. The `heavy` queue (transcribe, model download) runs concurrency 1. The `light` queue (silence, peaks, track, render-audio, analyze-image) runs `min(2, cores/4)`. A second transcribe request while one runs is queued (state `queued`), not rejected.

### 4.6 Accelerator grammar (hotkeys, keystrokes, macros)

```
accelerator := modifier* key
modifier    := ("Ctrl" | "Alt" | "Shift" | "Cmd" | "Opt" | "Meta") "+"
key         := [A-Z] | [0-9] | "F"[1-24] | "Space" | "Enter" | "Tab" | "Esc" | "Backspace" | "Delete"
             | "Up" | "Down" | "Left" | "Right" | "Home" | "End" | "PageUp" | "PageDown"
             | "Comma" | "Period" | "Slash" | "Semicolon" | "Quote" | "BracketLeft" | "BracketRight"
             | "Backslash" | "Minus" | "Equal" | "Backquote" | "Num"[0-9]
```

`Opt` ≡ `Alt` and `Meta` ≡ `Cmd` on macOS / `Win` on Windows. Parsed by `src/core/input/accelerator.ts` (TS) and `native/helper/src/input/accelerator.cpp`. Both are tested against the shared fixture `tests/fixtures/accelerators.json`, which the C++ tests read too.

### 4.7 `HelperApi` (TS client contract)

```ts
// src/bridge/helper-api.ts
export interface HelperApi {
  status(): HelperStatus;                                   // 'stopped' | 'starting' | 'ready' | 'error' + health
  start(): Promise<HealthInfo>;                             // only the background extension spawns
  health(): Promise<HealthInfo>;
  models(): Promise<ModelInfo[]>;
  downloadModel(id: ModelId): Promise<JobHandle<void>>;
  importModel(id: ModelId, path: string): Promise<ModelInfo>;
  transcribe(r: TranscribeRequest): Promise<JobHandle<TranscriptJson>>;
  silence(r: SilenceRequest): Promise<JobHandle<SilenceResult>>;
  peaks(a: AudioSource, pps: number): Promise<JobHandle<{ peaks: number[]; rms: number[] }>>;
  track(r: TrackRequest): Promise<JobHandle<TrackResult>>;
  renderAudio(a: AudioSource, outPath: string): Promise<JobHandle<{ path: string }>>;
  analyzeImage(path: string, op: 'alphaBounds' | 'histogram' | 'bannerDetect'): Promise<JobHandle<unknown>>;
  probe(path: string): Promise<MediaProbe>;
  sourceFrame(path: string, timeSec: number, outPath: string, maxWidth?: number): Promise<{ path: string; width: number; height: number }>;
  clipboardState(): Promise<{ hasImage: boolean; formats: string[] }>;
  clipboardImage(dir: string, basename: string): Promise<{ path: string; width: number; height: number } | null>;
  setHotkeys(b: HotkeyBinding[]): Promise<{ registered: string[]; failed: { id: string; reason: string }[] }>;
  setSmartPaste(enabled: boolean): Promise<void>;
  focus(): Promise<FocusInfo>;
  fonts(): Promise<{ family: string; styles: string[] }[]>;
  keystroke(accelerator: string): Promise<void>;
  permissions(): Promise<{ accessibility: 'granted' | 'denied' | 'not-required' }>;
  promptAccessibility(): Promise<void>;
  registerUriScheme(): Promise<boolean>;
  controlSurface(op: 'command' | 'play' | 'stop' | 'list', commandId?: string): Promise<{ executed: boolean; commands?: string[] }>;
  on<T extends HelperEvent['type']>(type: T, fn: (e: Extract<HelperEvent, { type: T }>) => void): () => void;
}
export interface JobHandle<R> {
  jobId: string;
  progress$: { subscribe(fn: (p: { progress: number; stage: string; etaMs?: number }) => void): () => void };
  partial$?: { subscribe(fn: (segments: TranscriptSegmentWire[]) => void): () => void };
  result: Promise<R>;                                      // rejects HelperError{code:'CANCELLED'} on cancel
  cancel(): Promise<void>;
}
```

Implementations:

* `src/bridge/cep/helper-client.ts`: HTTP through Node `http.request` (from `cep_node.require('http')`), WS through the browser `WebSocket`, with exponential reconnect (0.5, 1, 2, 4, max 8 s). On reconnect it re-subscribes active jobs by polling `GET /v1/jobs/{id}` once.
* `src/bridge/mock/mock-helper.ts`: in-process, deterministic, driven by fixtures (§8).
* `src/bridge/node/helper-client-node.ts`: same as the CEP client, using the Node `ws`-free minimal WS client in `src/bridge/node/mini-ws.ts`. Used by integration tests against `scripts/mock-helper-server.mjs`.

---

## 5. Module (tool) architecture inside the panel

Each tool is a folder `src/panel/modules/<tool-id>/` with this fixed shape:

```
index.ts          export const module: ToolModule
view.ts           DOM rendering (pure functions creating elements; no frameworks)
controller.ts     orchestrates core + bridge; owns the tool's state machine
state.ts          typed state + reducer (pure; unit-tested)
<tool>.css        scoped with .tx-tool-<id> prefix
```

```ts
// src/panel/modules/types.ts
export interface ToolModule {
  id: ToolId;                                   // see FEATURES §0.2
  tabId: TabId;                                 // which tab hosts it
  title: string; icon: IconName; group: 'text' | 'workflow' | 'animator';
  requires: { helper?: boolean; caps?: (keyof HostCapabilities)[]; native?: ('extendScriptLib' | 'controlSurface' | 'importer')[] };
  mount(el: HTMLElement, ctx: ToolContext): ToolInstance;
  commands?: CommandDescriptor[];               // contributed to SearchBar index
  deepLinks?: DeepLinkRoute[];                  // contributed to texther:// router
}
export interface ToolInstance { unmount(): void; onVisible?(): void; onHidden?(): void; onSequenceChanged?(s: SequenceSummary | null): void }
export interface ToolContext {
  host: HostClient; helper: HelperApi; store: AppStore; settings: SettingsStore; bus: EventBus;
  busy: BusyController; toast: ToastController; undo: UndoController; caps: HostCapabilities;
  i18n: I18n; paths: AppPaths; fs: FileSystem; clock: Clock;
}
```

**Multiple instances:** with Split View the same tab can appear only **once**. A tab moves between panes; it is never duplicated, so module singletons are safe. `mount` and `unmount` are called when a tab is first shown or closed. Hidden panes keep their instance (`onHidden`) so state is preserved.

**Long-running jobs** go through `BusyController.run(label, fn, { cancellable })`. It emits `com.texther.busy`, drives the Busy Indicator (Off/Banner/Glow), wires an `AbortController`, and turns errors into toasts.

---

## 6. Local storage layout

`AppPaths` (`src/bridge/node/paths.ts`, mirrored in `native/helper/src/platform/paths.*`):

| Purpose | Windows | macOS |
|---|---|---|
| `dataDir` (settings, user data) | `%APPDATA%\Texther\` | `~/Library/Application Support/Texther/` |
| `modelsDir` | `%LOCALAPPDATA%\Texther\models\` | `~/Library/Application Support/Texther/models/` |
| `cacheDir` (frames, waveforms, temp audio) | `%LOCALAPPDATA%\Texther\cache\` | `~/Library/Caches/Texther/` |
| `logsDir` | `%LOCALAPPDATA%\Texther\logs\` | `~/Library/Logs/Texther/` |
| per-project media (pastes, beeps, card PNGs) | `<projectDir>/Texther Media/<kind>/` (falls back to `cacheDir/media/` when the project is unsaved) | same |

`dataDir` tree (all JSON is UTF-8 and pretty-printed with 2 spaces; every file has a `version` field and a migration in `src/core/settings/migrations.ts`):

```
Texther/
  settings.json            AppSettings (FEATURES §0.6)
  layout.json              SplitLayoutState
  run/session.json         { port, token, pid, protocol, startedAt }   (helper-owned, 0600)
  run/helper.lock
  favorites.json           { version, items: FavoriteRef[] }            (library + searchbar + animations)
  macros/<id>.txmacro      one file per macro (FEATURES §6.6)
  presets/animated-captions/<id>.json
  presets/manual-animations/profiles/<id>.json
  presets/curves/<id>.json           (Ease curve library, user part)
  presets/zoom/<id>.json             (Zoom favorites)
  presets/library-edit/<id>.json     (Browse|Edit text/font/color presets)
  library/user-index.json            UserLibraryIndex
  library/items/<uuid>/…             copied user assets (optional "copy into library" mode)
  dictionaries/replace-words.json
  dictionaries/censor-custom.json
  timer/db.json            TimerDb (clients, categories, tags, projects, sessions)
  timer/archive/<yyyy>.json
  notes/<projectKey>.json  NotebookSet per project
  tracks/<id>.json         Saved Tracks (TrackResult + meta)
  transcripts/<projectKey>/<sequenceId>-<iso>.json   cached TranscriptJson
  captionsets/<projectKey>/<captionSetId>.json       CaptionSet (FEATURES §2.9) — shared by UI and MCP
  mcp-clients.json         approved MCP clients { name, approvedAt, lastSeen }
  mcp-activity.json        AI activity log (last 500 calls, no content payloads)
  caps-cache.json          last HostCapabilities per Premiere build
```

`projectKey` = `sha1(app.project.path normalised lowercase on Windows)` (hex, first 16 chars). `documentID` is stored alongside to detect "Save As" and offer to migrate data.

**Atomic writes:** `NodeFileStore.writeJson` writes `file.tmp-<pid>-<rand>`, `fsync`s, renames over the target, keeps `file.bak` (previous version) and retries the rename up to 5 times at 50 ms for Windows AV locks. **Concurrency:** extensions can write the same files, so each store keeps an in-memory cache that is invalidated by `com.texther.settings.changed` and checks `mtimeMs` before writing. On a conflict it re-reads and re-applies the patch (patch-based API `store.update(file, draft => …)`).

Storage adapters (`src/bridge/storage/`): `NodeFileStore` (CEP), `LocalStorageStore` (browser demo, key prefix `texther:`), `MemoryStore` (tests). All implement:

```ts
export interface KvFileStore {
  readJson<T>(rel: string, fallback: () => T): Promise<T>;
  writeJson<T>(rel: string, value: T): Promise<void>;
  update<T>(rel: string, fallback: () => T, mutate: (draft: T) => T | void): Promise<T>;
  list(relDir: string, ext?: string): Promise<string[]>;
  remove(rel: string): Promise<void>;
  watch?(rel: string, fn: () => void): () => void;
}
```

---

## 7. Cross-cutting services

### 7.1 Settings
`src/core/settings/schema.ts` defines `AppSettings` with defaults and validation (hand-written validators; no runtime schema library). `SettingsStore` wraps `KvFileStore`, with `get(path)`, `set(path, value)` and `subscribe(path, fn)`. Changes broadcast `com.texther.settings.changed`.

### 7.2 Logging
`src/core/util/log.ts` provides a ring buffer (2,000 entries) plus a sink to `logsDir/panel-YYYYMMDD.log` (rotated after 7 days). **Logs never contain transcript text, clip names or file paths unless `settings.debug.verboseLogs` is true.** Settings ▸ About ▸ "Copy diagnostics" exports caps, versions and the last 200 log lines for bug reports. Nothing is ever sent anywhere automatically.

### 7.3 i18n
UI strings live in `src/panel/i18n/en.json` and `src/panel/i18n/pl.json`. **Both ship in v1, and Polish is release-blocking.** `I18n.t(key, vars)` supports an ICU subset including Polish plural categories (`one/few/many/other`). The locale is resolved from settings, then the Premiere UI locale, then the OS locale. Number, date and currency formatting goes through `Intl` with the UI locale. Full spec: [`LOCALIZATION.md`](LOCALIZATION.md). Data-language tables (whisper languages, profanity languages, timestamp languages, currencies) are separate data modules in `src/core/**/data/`.

### 7.4 Command registry
`src/core/search/registry.ts` holds a global registry of `CommandDescriptor`s, contributed by tools and the built-in Premiere command catalogue (FEATURES §6.2). The SearchBar, macros, hotkeys and deep links all execute through the single function `runCommand(id, args, ctx)`, so every invocation path behaves the same.

### 7.5 Undo
* Premiere's own undo stack gets one entry per DOM call, which is not reliable for grouping. Texther keeps its **own** undo for the Animator window (20 steps, FEATURES §15.4) and for destructive bulk operations (Cut Silence on a non-copy sequence, Auto Censor, Motion→Transform). Each records an `UndoEntry { label, apply(): Promise<void> /*revert*/, sizeBytes }` built from `param.read` snapshots or a list of created clips/markers.
* Bulk timeline cuts default to **working on a sequence copy** (`sequence.clone`), so the user's original sequence is the undo.

### 7.6 Deep links
`texther://<route>?<query>`, parsed by `src/core/deeplink/parse.ts`:

| Route | Example | Effect |
|---|---|---|
| `cmd/<commandId>` | `texther://cmd/tx.clip.razorAll` | `runCommand` |
| `macro/<macroId>` | `texther://macro/7f3c…` | run macro |
| `animation/<id>` | `texther://animation/move.slide-up?dir=in&frames=12` | apply to selection |
| `library/<itemId>` | `texther://library/u:3fa2…?at=playhead` | insert library item |
| `tool/<toolId>` | `texther://tool/zoom` | focus the tab (opens the panel via `requestOpenExtension`) |
| `searchbar` | `texther://searchbar?q=blur` | open the palette with a query |
| `paste-image` | `texther://paste-image` | run Paste Image |
| `timer/<action>` | `texther://timer/toggle` | start/stop/toggle |

Unknown routes produce a toast "Unknown Texther link" and are logged. Deep links run **only** when an Adobe app or the Stream Deck software triggered them while Premiere is running. Destructive commands (`cut-silence.apply`, `censor.apply`) require `confirm=1` in the query and still ask in the UI unless `settings.deeplinks.allowUnattended` is on.

---

## 8. Mock Bridge (Premiere-free development & tests)

### 8.1 Components

| File | Purpose |
|---|---|
| `src/bridge/mock/ppro-dom/` | TypeScript implementation of the Premiere ExtendScript DOM subset Texther uses: `app`, `app.project`, `ProjectItem`, `Sequence`, `Track`, `TrackItem`, `Component`, `ComponentParam`, `MarkerCollection`, `Time`, `qe` (QE DOM subset: `qe.project.getActiveSequence().getVideoTrackAt(i).getItemAt(j).addVideoEffect`, `razor`, `exportFramePNG`, `getVideoEffectList`, `addTracks`), plus `File`, `Folder`, `$` (`$.writeln`, `$.os`, `$.fileName`), `ExternalObject` (throws "not found" unless a fake is registered). All state is in-memory and serialisable (`toJSON` / `fromJSON`) |
| `src/bridge/mock/ppro-dom/fs.ts` | In-memory filesystem shared by `File`/`Folder` and by `MockHelper` (so a PNG "written" by the helper can be imported by the mock project) |
| `src/bridge/mock/jsx-vm-host.ts` | `HostClient` that **executes the real `dist/cep/jsx/texther.jsx`** inside an isolated scope: in Node through `vm.runInNewContext` with the DOM globals; in the browser through `new Function('app','qe','File','Folder','$','ExternalObject', bundle + '; return TX;')`. Calls go through `TX.dispatch` exactly as in CEP. The bundle is imported as a raw string via Vite `?raw` (browser) or read from disk (Node) |
| `src/bridge/mock/mock-helper.ts` | Deterministic `HelperApi`: transcribe returns a fixture transcript (or synthesises words from a lorem table with stable timing for any duration); silence derives ranges from a synthetic envelope (`seeded PRNG`); track returns a smooth parametric path; clipboard holds an injectable PNG; hotkeys and focus are driven by the demo inspector. Supports `latencyMs`, `failNext(code)` and progress emission at 10 Hz |
| `src/bridge/mock/scenarios/*.json` | Ready-made projects: `empty.json`, `podcast-2cam.json` (2 video + 3 audio tracks, 12 min, cuts every 6–20 s), `reels-vertical.json` (1080×1920 talking head + b-roll), `qa-problems.json` (gaps, 1-frame bleed, offline media, Warp Stabilizer, duplicates, nested sequence), `keyframes.json` (clips with Motion keys) |
| `scripts/mock-helper-server.mjs` | Real HTTP+WS server implementing the §4 protocol on top of `mock-helper` logic, for protocol and integration tests and for running the CEP build in a browser against a "live" helper |

### 8.2 Bridge factory

```ts
// src/bridge/index.ts
export type BridgeMode = 'cep' | 'mock';
export interface Bridge { mode: BridgeMode; host: HostClient; helper: HelperApi; store: KvFileStore; fs: FileSystem; paths: AppPaths; bus: EventBus; env: EnvInfo }
export function detectMode(): BridgeMode;            // 'cep' iff window.__adobe_cep__ exists, overridable with ?mode=mock
export async function createBridge(opts?: { mode?: BridgeMode; scenario?: string }): Promise<Bridge>;
```

In mock mode the `EventBus` is an in-memory emitter that also uses `BroadcastChannel('texther')`, so the demo's panel, searchbar and animator pages (opened in separate browser tabs) talk to each other just as in CEP.

### 8.3 Demo inspector (`src/demo/`)
`npm run dev` opens `http://localhost:5173/demo/`, which shows:

* **Left:** the real panel at a resizable width (320–1200 px), plus buttons to open the searchbar and animator pages.
* **Right ("Mock Premiere"):** a canvas timeline of the mock sequence (tracks, clips, markers, keyframe dots, playhead you can drag), an Effect Controls-like list for the selected clip, the scenario picker, a helper-state toggle (stopped/ready/error), a focus-app simulator, "Fire hotkey", "Put image on clipboard", "Trigger deep link", and "Reset". Every mutation the panel makes is visible there immediately. This is the primary manual QA surface while Premiere is unavailable.

---

## 9. Capability probe & DOM-risk register

`TX.caps()` runs once per session (cached in `caps-cache.json` per Premiere build). Each check is wrapped in `try/catch` and must not modify the project, with one exception: `timeRemap` and `trackItemDisabled` are probed by reading property descriptors or `typeof` where possible. Where a write test is unavoidable (`interpolationTypes`), it runs only from Settings ▸ Diagnostics ▸ "Run deep probe", on a temporary sequence that is deleted afterwards.

| Capability | Detection | Fallback when false |
|---|---|---|
| `qe` | `app.enableQE(); typeof qe !== 'undefined' && qe.project` | Razor → disabled (Cut Silence uses "disable segments" mode via `clip.setProps` trimming); exportFramePng → helper `media/frame` from the source clip; effect list → static catalogue |
| `captionsCreate` | `typeof Sequence.prototype.createCaptionTrack === 'function'` (via the active sequence) | Export `.srt` and ask the user to import it manually (toast with "Reveal file") |
| `captionsRead` | caption track items exposing text (probe several accessors) | "Timeline captions" source = import an `.srt` file |
| `timeRemap` | find the component with matchName or displayName "Time Remapping" and check its `Speed` param supports `addKey` | Speed Ramping disabled, with an explanation |
| `trackItemDisabled` | `'disabled' in trackItem` | Censor "cut & disable" → "cut & mute (volume −∞)" |
| `trackIsSolo` | `typeof track.isSolo === 'function'` | Treat solo as unknown; UI hint "Solo state can't be read — select tracks explicitly" |
| `effectMatchNames` | `component.matchName` non-empty | Localised display-name table `src/core/premiere/effect-names.ts` |

`TX.probeReport()` returns a large JSON document (API surface of `app`, sample component and param listings, constant values) that the maintainer pastes into `docs/DOM_PROBE_RESULTS.md` during the first real-Premiere session (PLAN phase 15).

---

## 10. Native components interplay

| Component | Loaded by | Used for | Fallback |
|---|---|---|---|
| **TextherHelper** | background extension (spawn) | STT, VAD, silence, peaks, tracking, hotkeys, deep links, focus, clipboard, keystrokes | Features show "Helper required". Panel works fully otherwise |
| **TX_ExtendScriptLib** (ExternalObject) | `21_native.jsx`: `new ExternalObject('lib:' + extRoot + '/bin/<plat>/TX_ExtendScriptLib')` | Fast hashing of media files (Scanner duplicate detection by content), fast JSON stringify of big snapshots, high-resolution timer for perf logs | Pure ES3 implementations (slower) |
| **TX_ControlSurface** | Premiere at launch (MediaCore plug-in) | Executes Premiere menu/keyboard commands by command ID for the SearchBar "Premiere commands" category. Talks to the helper through a tiny localhost client (same token scheme) | Keystroke synthesis via helper using the user's `.kys` shortcut file, then "unsupported" |
| **TextherImporter** | Premiere (MediaCore importer) | Synthetic media `.txsynth` (JSON descriptor → solid, gradient, tone/beep audio of exact length, countdown) so Censor beeps and placeholder plates need no rendered files | TS writes WAV (`src/core/audio/wav.ts`) / PNG (canvas) files instead |

Details are in [`NATIVE_STACK.md`](NATIVE_STACK.md) §8.
