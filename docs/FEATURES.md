# Texther — Functional Specification

> Normative. Section numbers (§P, §1 … §19) are referenced from `PLAN.md` acceptance criteria and from code comments (`// spec: FEATURES §7.3`). Wire types (`HostApi`, `HelperApi`, `ClipRef`, `TranscribeRequest` …) are defined in [`ARCHITECTURE.md`](ARCHITECTURE.md). Visual details are in [`UI_DESIGN.md`](UI_DESIGN.md). Polish/English localization is in [`LOCALIZATION.md`](LOCALIZATION.md). The AI agent (MCP) interface is in [`MCP_INTEGRATION.md`](MCP_INTEGRATION.md).
>
> **(probe)** marks behaviour that depends on a Premiere DOM capability (ARCHITECTURE §9). The listed fallback is mandatory.

---

## 0. Conventions

### 0.1 Groups, tabs and the 19 tools

| # | Tool ID | Name | Group | Hosting tab (`TabId`) | Needs helper |
|---|---|---|---|---|---|
| 1 | `reels-captions` | Reels Captions | Text | `text-animate` (sub-tab "Reels") | transcribe step only |
| 2 | `transcribe` | Transcribe | Text | `transcribe` | yes |
| 3 | `animated-captions` | Animated Captions | Text | `text-animate` (sub-tab "Animated") | speech source only |
| 4 | `manual-animations` | Manual Animations | Text | `text-animate` (sub-tab "Manual") | no |
| 5 | `animations-library` | Animations Library | Workflow | `library` (sub-tab "Animations") | no |
| 6 | `user-library` | User Library | Workflow | `library` (sub-tab "User") | no |
| 7 | `searchbar` | SearchBar (palette, shortcuts, macros) | Workflow | `search` + popup extension | hotkeys / deep links |
| 8 | `cut-silence` | Cut Silence | Workflow | `cut-silence` | yes |
| 9 | `auto-censor` | Auto Censor | Workflow | `censor` | yes |
| 10 | `paste-image` | Paste Image | Workflow | `paste` | yes (clipboard) |
| 11 | `timer` | Timer | Workflow | `timer` | focus detection |
| 12 | `notes` | Notes | Workflow | `notes` | no |
| 13 | `scanner` | Scanner | Workflow | `scanner` | optional (banner detect) |
| 14 | `tracker` | Tracker | Animator | `tracker` | yes |
| 15 | `zoom` | Zoom & Infinity Zoom | Animator | `zoom` | optional (Auto SFX peaks) |
| 16 | `ease-keyframes` | Ease Keyframes | Animator | `animator` (sub-tab "Ease") + animator window | no |
| 17 | `speed-ramping` | Speed Ramping | Animator | `animator` (sub-tab "Ramp") | no |
| 18 | `anchor-control` | Anchor Control | Animator | `animator` (sub-tab "Anchor") | optional (visible content) |
| 19 | `motion-to-transform` | Motion to Transform | Animator | `animator` (sub-tab "Transfer") | no |

Group 2 has 9 tools because the Animations Library and the User Library are separate tools that share one tab.

Default tab order (user-reorderable): `text-animate, transcribe, library, search, cut-silence, censor, paste, timer, notes, scanner, tracker, zoom, animator`. 13 tabs in total.

```ts
// src/core/model/ids.ts
export type ToolId = 'reels-captions' | 'transcribe' | 'animated-captions' | 'manual-animations' | 'animations-library'
  | 'user-library' | 'searchbar' | 'cut-silence' | 'auto-censor' | 'paste-image' | 'timer' | 'notes' | 'scanner'
  | 'tracker' | 'zoom' | 'ease-keyframes' | 'speed-ramping' | 'anchor-control' | 'motion-to-transform';
export type TabId = 'text-animate' | 'transcribe' | 'library' | 'search' | 'cut-silence' | 'censor' | 'paste'
  | 'timer' | 'notes' | 'scanner' | 'tracker' | 'zoom' | 'animator';
export type AnimatorTab = 'ease' | 'ramp' | 'anchor' | 'transfer';
```

### 0.2 Shared UX rules (every tool)

1. **Preconditions banner:** if a tool needs an open project, an active sequence, a selection, the helper or a capability that is missing, it shows an inline `Notice` at the top with one primary fix action ("Open a sequence", "Start helper", "Download model…", "Why is this disabled?"). The tool is never just blank.
2. **Long work** always runs through the `BusyController` and has a Cancel button. A finished job shows a toast with a summary and, where it applies, `Undo` / `Reveal file` / `Jump to`.
3. **Non-destructive defaults:** timeline-destructive tools (Cut Silence, Censor cut mode, Motion→Transform) default to *working on a copy* or *recording a Texther undo entry*.
4. **Remember last-used values** per tool in `settings.json → tools.<toolId>.lastUsed`.
5. **Locked tracks are never modified.** Operations that would desync locked tracks ask first.
6. **Frame snapping:** all video edits snap to sequence frames. Displayed times use the sequence timecode format.

### 0.3 Keyboard shortcuts

| Scope | Windows | macOS | Action | Configurable |
|---|---|---|---|---|
| Global (Premiere foreground, via helper) | `Ctrl+Space` | `Opt+Space` | Open SearchBar popup | yes |
| Global (Premiere foreground, Win LL hook) | `Ctrl+V` *(only when the clipboard holds an image, see §10)* | — | Smart Paste Image | on/off |
| Global (Premiere foreground) | — | `Ctrl+Cmd+V` | Paste Image | yes |
| Global | user-assigned | user-assigned | Run command / macro / animation | yes |
| Panel focused | `Ctrl+1…9`, `Ctrl+0` | `Cmd+1…9`, `Cmd+0` | Switch to tab n / last tab | no |
| Panel focused | `Ctrl+\` / `Ctrl+Shift+\` | `Cmd+\` / `Cmd+Shift+\` | Split focused pane right / down (moves next tab into the new pane) | no |
| Panel focused | `Ctrl+Alt+W` | `Cmd+Opt+W` | Close focused pane (tab returns to bar) | no |
| Panel focused | `Ctrl+,` | `Cmd+,` | Settings | no |
| Panel focused | `Esc` | `Esc` | Close modal / popover / cancel drag | no |
| Animator focused | `Ctrl+Z` / `Ctrl+Shift+Z` | `Cmd+Z` / `Cmd+Shift+Z` | Texther undo / redo (20 steps) | no |
| SearchBar | `↑ ↓`, `Enter`, `Shift+Enter`, `Tab`, `Ctrl+D`, `Esc` | same with Cmd | navigate, run, run & keep open, cycle category, toggle favourite, close | no |

The panel calls `CSInterface.registerKeyEventsInterest()` with exactly the keys above, so Premiere does not receive them while the panel has focus.

### 0.4 Global data types (in `src/core/model/`)

```ts
export interface Seconds { readonly __s: unique symbol }  // documentation only; plain number at runtime
export interface TimeSpanSec { start: number; end: number }
export interface FavoriteRef { kind: 'command' | 'effect' | 'preset' | 'animation' | 'library' | 'macro' | 'curve' | 'zoom'; id: string; addedAt: string }
export type CommandSource = 'searchbar' | 'hotkey' | 'deeplink' | 'macro' | 'ui';
export interface CommandDescriptor {
  id: string;                                        // 'tx.clip.razorAll', 'effect:video:AE.ADBE Gaussian Blur 2', 'macro:<uuid>'
  title: string; subtitle?: string; category: SearchCategory; keywords: string[]; icon: IconName;
  target: 'none' | 'selection' | 'playhead' | 'sequence';
  run(args: Record<string, unknown> | undefined, ctx: CommandContext): Promise<CommandResult>;
  available?(ctx: CommandContext): true | string;    // string = reason it's unavailable
}
export type SearchCategory = 'premiere' | 'videoEffect' | 'audioEffect' | 'videoTransition' | 'audioTransition'
  | 'preset' | 'animation' | 'library' | 'macro' | 'texther';
```

### 0.5 Busy, toasts, errors
See §P.4 and §P.5. Error toasts show a human sentence plus "Details" (error code and message). Errors are never `alert()`.

### 0.6 `AppSettings` (top-level, `settings.json`)

```ts
export interface AppSettings {
  version: 1;
  ui: { language: 'auto' | 'en' | 'pl'; busyIndicator: 'off' | 'banner' | 'glow'; density: 'compact' | 'comfortable'; reduceMotion: boolean;
        hoverPreviews: boolean; confirmDestructive: boolean; toastDurationMs: number /*4000*/ };
  mcp: { enabled: boolean /*false*/; permission: 'read' | 'edit' | 'full' /*'edit'*/; confirmDestructive: boolean /*true*/;
         allowFrames: boolean /*false*/ };                       // approved clients live in mcp-clients.json (MCP_INTEGRATION §4)
  helper: { autoStart: boolean; customPath?: string; resident: boolean; device: 'auto' | 'cpu' | 'gpu'; threads?: number };
  hotkeys: { searchbar: string; pasteImageMac: string; smartPasteWin: boolean; bindings: HotkeyBinding[] };
  deeplinks: { enabled: boolean; allowUnattended: boolean };
  transcription: { model: 'fast' | 'precise'; language: 'auto' | string; vad: boolean };
  paths: { mediaFolderMode: 'project' | 'cache'; sfxFolder?: string; whooshFolder?: string };
  privacy: { streamerMode: boolean };
  debug: { verboseLogs: boolean; mockMode: boolean };
  tools: Partial<Record<ToolId, { lastUsed?: unknown }>>;
}
```

---

## §P. Panel Shell & UX

### P.1 Tab bar
* Horizontal and scrollable when overflowing. Mouse-wheel scrolls it horizontally. Chevron buttons appear at the edges on overflow. The active tab auto-scrolls into view.
* Each tab shows an icon and a label. Below 360 px panel width only icons show, with a tooltip.
* A tab that is visible in a pane gets the "active in pane" underline. The focused pane's tab is highlighted in amber.
* Right-click menu: "Open in new pane →/↓", "Move to pane…", "Hide tab", "Reset tab order". Hidden tabs are restored in Settings ▸ Tabs.
* Tabs are reordered by dragging within the bar (8 px drag threshold).
* An overflow `⋯` menu at the far right lists every tab, plus Settings, About and "Open Animator window".

### P.2 Split View (up to 2×2)
* A pane shows exactly one tab. A tab can be in at most one pane. The maximum is **4 panes**.
* **Allowed layouts** (`SplitLayoutKind`): `single`, `cols-2`, `rows-2`, `cols-2-right-split` (left full height, right split into 2), `cols-2-left-split`, `rows-2-bottom-split`, `rows-2-top-split`, `grid-4`.
* **Drag & drop:** drag a tab from the bar (or a pane's header) over a pane. Five drop zones appear: left/right/top/bottom edge strips (25% of the pane each) and the centre. Centre replaces the pane's tab, and the old tab goes back to the bar. An edge splits that pane in that direction if the result is an allowed layout (≤ 4 panes, max 2 per axis). A disallowed zone shows a "not-allowed" outline and does nothing on drop. `Esc` cancels.
* Dragging a pane header out of the panel area, or onto the tab bar, closes that pane.
* **Splitters:** draggable 4 px gutters. Ratios are clamped to [0.2, 0.8]. Double-click resets to 0.5. Keyboard: focus the gutter, then arrow keys move it 2%.
* **Minimum pane size:** 240×180 px. If the panel is resized below what the layout needs, panes collapse into stacked tabs (a temporary `single` view with a pane switcher) without losing the persisted layout.
* **Persistence:** `layout.json` is written 300 ms after the last change (debounced) and restored at start-up. Unknown or hidden tabs are dropped. An invalid file falls back to `single` with the first tab.

```ts
// src/core/layout/split.ts  (pure, 100% unit-tested)
export type PaneId = 'p1' | 'p2' | 'p3' | 'p4';
export type SplitLayoutKind = 'single' | 'cols-2' | 'rows-2' | 'cols-2-right-split' | 'cols-2-left-split'
  | 'rows-2-bottom-split' | 'rows-2-top-split' | 'grid-4';
export interface SplitLayoutState {
  version: 1;
  kind: SplitLayoutKind;
  panes: { id: PaneId; tab: TabId }[];             // order = reading order (top-left → bottom-right)
  ratios: { col: number; row: number; colTop?: number; colBottom?: number; rowLeft?: number; rowRight?: number };
  focused: PaneId;
  tabOrder: TabId[]; hiddenTabs: TabId[];
}
export type DropZone = 'left' | 'right' | 'top' | 'bottom' | 'center';
export function canDrop(s: SplitLayoutState, tab: TabId, target: PaneId, zone: DropZone): boolean;
export function dropTab(s: SplitLayoutState, tab: TabId, target: PaneId, zone: DropZone): SplitLayoutState;
export function closePane(s: SplitLayoutState, pane: PaneId): SplitLayoutState;  // neighbour absorbs space
export function paneRects(s: SplitLayoutState, w: number, h: number, gutter: number): Record<PaneId, { x: number; y: number; w: number; h: number }>;
export function validateLayout(x: unknown, knownTabs: TabId[]): SplitLayoutState;  // never throws
```

Transition table (normative, tested): from `single`, an edge drop gives `cols-2` (left/right) or `rows-2` (top/bottom). From `cols-2`, top/bottom on the right pane gives `cols-2-right-split`, and on the left pane gives `cols-2-left-split`. From `cols-2-right-split`, top/bottom on the left pane gives `grid-4`. The `rows-*` cases are symmetric. A drop that would create 3 columns or 3 rows is rejected. Dropping a tab already shown in another pane **moves** it: the source pane closes first, then the drop applies to the resulting layout. If the target pane disappeared in that step, the drop is rejected.

### P.3 Settings modal
Sections: **General** (language Auto / English / Polski — LOCALIZATION §2; busy indicator, density, reduce motion, hover previews, confirm destructive), **AI & MCP** (enable MCP clients, permission level, allow frames, confirm destructive, approved clients with Revoke, copy-ready `claude mcp add …` command and `.mcp.json` snippet, AI activity log with per-entry Undo — MCP_INTEGRATION §4, §7), **Tabs** (visibility and order), **Helper** (status, start/stop, device Auto/CPU/GPU, threads, resident mode, logs folder), **Models** (status per model, Download / Import file… / Delete / Verify, size, location), **Shortcuts** (global bindings table, conflict detection, record-a-shortcut field), **Deep links** (enable, register `texther://` (Windows), allow unattended, copy example links), **Paths** (media folder mode, SFX folder, whoosh folder), **Privacy** (streamer mode; a statement that there is no telemetry, no network except explicit downloads), **Diagnostics** (capabilities table, run deep probe, copy diagnostics, mock mode toggle (dev builds)), **About** (version, licences → `THIRD_PARTY_LICENSES.md` viewer, project homepage link).

### P.4 Busy Indicator
`BusyState = { active: boolean; label: string; progress?: number /*0..1, undefined=indeterminate*/; cancellable: boolean; jobId?: string; owner: ToolId }`.
* **Off:** no chrome. Only the originating tool's inline progress shows.
* **Banner:** a 28 px strip at the top of the panel with the label, a progress bar, an ETA and Cancel. Several concurrent jobs show as "2 tasks running ▾" with a dropdown list.
* **Glow:** an animated amber inner glow around the panel border (pulsing at 1.6 s; static when `reduceMotion` is on). Hovering the top edge reveals a mini banner.
* The busy state is also mirrored to the background extension, so a job started from the SearchBar shows in the panel.

### P.5 Toasts
Bottom-right stack, max 3 visible, newest at the bottom. Kinds: `info | success | warning | error`. A toast auto-dismisses after `toastDurationMs` (errors stay until dismissed) and supports up to 2 actions. `ToastSpec = { kind; title; body?; actions?: { label: string; commandId?: string; run?: () => void }[]; durationMs?: number }`. When the panel is closed, the background extension queues toasts (max 20) and the panel shows them when it opens.

### P.6 Standalone browser demo
See ARCHITECTURE §8. Acceptance: every tool can be opened and its main flow completed against `podcast-2cam` / `reels-vertical` / `qa-problems` scenarios with visible effect in the Mock Premiere inspector.

### P.7 Languages & AI agent integration
* **Polish (pl) and English UI** ship in v1. Polish is release-blocking across the UI, transcription, caption typography, Notes, Censor and formatting. Full spec: [`LOCALIZATION.md`](LOCALIZATION.md).
* **MCP server** lets Claude Code and other MCP clients read sequences and create, edit, restyle, translate and render captions, plus a curated set of other actions, from a prompt. It is off by default, requires per-client approval, and is permission-levelled and fully audited. Full spec: [`MCP_INTEGRATION.md`](MCP_INTEGRATION.md). Human and agent edits share the **Caption Sets** model (§2.9).

---

## GROUP 1 — TEXT

## §1. Reels Captions (5-step wizard)

**Purpose:** turn speech into dynamic multi-word vertical-video caption cards (Reels/TikTok/Shorts), with keyword highlighting and embedded media, then animate them.

**Stepper UI:** `1 Transcribe → 2 Convert → 3 Range → 4 Layout → 5 Animate`. Each step has Back/Next. Steps 1–3 can be skipped if a transcript for the active sequence already exists (cached in `transcripts/`). The wizard state is serialisable and survives tab switches and panel reloads (`tools.reels-captions.lastUsed.session`).

### 1.1 Step 1 — Transcribe
Embeds the Transcribe tool's source controls (§2.2: tracks, range, model, language). Output: a `TranscriptJson` with words (`wordTimestamps` always on). Alternatively "Use existing transcript ▾" lists cached transcripts for this sequence, or "Import .json…" accepts a Texther transcript file.

### 1.2 Step 2 — Convert to graphics
Turns words into **caption units** (the editable model before layout):
```ts
export interface CaptionWord { id: number; text: string; start: number; end: number; keyword: boolean; emoji?: string;
                               embed?: EmbedRef; hidden?: boolean; style?: Partial<WordStyle> }
export interface EmbedRef { kind: 'image' | 'gif' | 'video'; path: string; libraryItemId?: string;
                            placement: 'above' | 'below' | 'replace' | 'background'; scale: number /*0.1..2*/ }
```
The UI is a word strip editor. Clicking a word lets you edit its text, merge it with the next word, split it, toggle keyword, add an emoji, attach media, or hide it (filler removal). There are bulk actions: "Remove fillers" (uses the per-language filler list `src/core/captions/data/fillers.ts`: en `um, uh, erm, like(?)`, …), "Auto-keywords" (§1.4.2) and "Apply Replace-words dictionary".

### 1.3 Step 3 — Select range
Options: Whole transcript / Sequence In–Out / Custom (two timecode fields plus "Use playhead"). Words outside the range are excluded. Output: `CaptionWord[]`.

### 1.4 Step 4 — Layout (cards)

#### 1.4.1 Card building (pure: `src/core/captions/reels-layout.ts`)
```ts
export interface ReelsLayoutOptions {
  maxWordsPerCard: number;     // default 3 (range 1–8)
  maxCharsPerLine: number;     // default 16
  maxLines: 1 | 2 | 3;         // default 2
  breakOnPunctuation: boolean; // default true (. ? ! , ;)
  breakOnPauseMs: number;      // default 350
  minCardMs: number;           // default 400
  holdLastWordMs: number;      // default 150 (card persists after last word end, capped by next card start)
  highlightMode: 'active-word' | 'keywords' | 'both' | 'none';   // default 'both'
  uppercase: boolean;
}
export interface Card { id: number; start: number; end: number; lines: CardLine[]; wordIds: number[]; embeds: EmbedRef[] }
export interface CardLine { words: { id: number; text: string; keyword: boolean }[] }
export interface CardState { cardId: number; start: number; end: number; activeWordId: number | null }   // one per word
export function buildCards(words: CaptionWord[], o: ReelsLayoutOptions, frameRate: FrameRate): Card[];
export function cardStates(cards: Card[]): CardState[];
```
Algorithm (deterministic): walk the visible words. Start a new card when the current card has `maxWordsPerCard` words, when adding the word would break `maxCharsPerLine × maxLines` under balanced wrapping, when the previous word ends with sentence punctuation (`breakOnPunctuation`), or when `word.start − prev.end ≥ breakOnPauseMs`. Wrap lines with **balanced wrapping**: choose the break that minimises the longest line, preferring breaks after punctuation. `card.start = first.start` and `card.end = min(last.end + holdLastWordMs, nextCard.start)`, padded to `minCardMs` if possible. Everything snaps to frames, with no overlaps (a 0-frame gap is allowed).

#### 1.4.2 Auto keywords (`src/core/captions/keywords.ts`)
Score each word: number/currency/percent +3; ALL-CAPS in the source +2; length ≥ 7 +1; not a stopword (per-language list, 12 languages in v1: en es fr de it pt nl pl ru tr ja zh; others → no stopword filter) +1; followed by `!` +1; at most 1 keyword per card (setting 0–3). Ties go to the longer word. Users can override by toggling.

#### 1.4.3 Style presets
```ts
export interface ReelsStyle {
  id: string; name: string;
  font: { family: string; weight: number; sizePx: number /*at 1080 wide*/; letterSpacing: number; lineHeight: number };
  fill: string; stroke?: { color: string; widthPx: number }; shadow?: { color: string; blur: number; dx: number; dy: number };
  highlight: { style: 'color' | 'box' | 'underline' | 'scale' | 'glow'; color: string; textColor?: string; radiusPx?: number; scale?: number };
  keyword: { color: string; style: 'color' | 'box' | 'emoji-accent' };
  position: { yPercent: number /*default 68*/; safeArea: 'tiktok' | 'reels' | 'shorts' | 'none' };
  background?: { color: string; paddingPx: number; radiusPx: number };
}
```
Built-in presets (`src/core/captions/data/reels-styles.ts`): `bold-pop`, `clean-white`, `boxed-amber`, `karaoke-green`, `neon`, `minimal-lower`, `stroke-heavy`, `subtle-shadow`. User presets are saved to `presets/reels/<id>.json`. **Safe areas** (fractions of a 1080×1920 frame that captions must avoid): tiktok `{top:0.12,bottom:0.20,right:0.15}`, reels `{top:0.10,bottom:0.22,right:0.12}`, shorts `{top:0.10,bottom:0.18,right:0.12}`. The layout clamps the text block inside them.

Fonts: the family list comes from helper `GET /v1/fonts` (see ARCHITECTURE §4.4). Without the helper, a curated list of fonts likely to be installed is checked with `document.fonts.check()`.

#### 1.4.4 Live preview
A 9:16 preview canvas shows the card at the scrubber position over a still of the sequence frame (`sequence.exportFramePng` at the card start, cached). Scrubber, Prev/Next card, and play preview (requestAnimationFrame stepping through card states; no audio).

#### 1.4.5 Rendering backends (`CaptionRenderer`)
```ts
export interface CaptionRenderer {
  id: 'raster' | 'mogrt';
  available(ctx): true | string;
  render(cards: Card[], states: CardState[], style: ReelsStyle, seq: SequenceInfo, out: RenderTarget,
         onProgress: (p: number) => void, signal: AbortSignal): Promise<PlacedCaptionClip[]>;
}
```
* **`raster` (default, always available):** renders each `CardState` to a **full-frame transparent PNG** at sequence resolution using Canvas 2D in the panel (`src/panel/modules/text-animate/reels/raster-renderer.ts`; the drawing code is a pure function of `(ctx2d, state, style, frameSize)` so it can run on OffscreenCanvas). Identical states are deduplicated by content hash. Files are written to `<mediaFolder>/Reels Captions/<sequenceName>-<yyyyMMdd-HHmmss>/card-0001-w03.png`, imported into bin `Texther/Reels Captions/<same name>` and placed back-to-back on the **lowest video track that is free** for the whole range (a new track is added if needed), each clip trimmed to its state duration.
* **`mogrt` (optional):** used when `assets/mogrt/reels/<style>.mogrt` exists and satisfies the template contract (§3.4). One MOGRT clip per card; `Active Word` keyframes act as hold keys.
* **Embeds:** each `EmbedRef` is imported and placed on the track **above** the caption track for the word's duration (images and GIFs: the GIF imports as an animated still sequence in Premiere 25 — if the import fails, the first frame is used and a warning is shown), with Motion scale and position computed from `placement` relative to the text block bounds the renderer returns.

### 1.5 Step 5 — Animate
Picks an In and/or Out animation from Manual Animations (§4) and applies it to every placed caption clip. Card-level options: "Animate first word state only" (default on — only the first PNG of each card gets the In animation and only the last gets the Out, so per-word swaps do not re-animate). Optional "Pop active word" for the raster backend is baked into the PNG states (scale highlight style).

**Edge cases:** an empty transcript goes back to step 1 with a notice. A non-vertical sequence shows the warning "Optimised for 9:16 — continue?" and the layout uses the frame aspect. Missing font falls back to `Arial`/`Helvetica` with a warning. More than 2,000 card states triggers a confirm dialog with the estimated disk use. Cancel mid-render deletes the PNGs written so far and imports nothing.

---

## §2. Transcribe

### 2.1 Purpose
100% offline speech-to-text using whisper.cpp (`large-v3-turbo` "Fast", `large-v3` "Precise", GGML Q5_0) plus Silero VAD v5.1.2. Output: a caption track from `.srt` and/or a `.json` word-timestamp export.

### 2.2 UI controls
| Control | Values | Default |
|---|---|---|
| Model | Fast (large-v3-turbo-q5_0, ~0.55 GB) · Precise (large-v3-q5_0, ~1.1 GB) | Fast |
| Language | Auto-detect + 99 whisper languages (searchable list, `src/core/transcript/data/whisper-languages.ts`, code + English name + native name) | Auto |
| Task | Transcribe · Translate to English | Transcribe |
| Audio tracks | checklist A1…An showing name, mute state (🔇), solo state if `trackIsSolo` (probe) | all *unmuted* tracks |
| Range | Whole sequence · In–Out (disabled if no In/Out) · Selected clips | In–Out if set, else Whole |
| Device | Auto · CPU · GPU | Auto (settings) |
| VAD | on/off + threshold slider 0.2–0.8 | on, 0.5 |
| Output | ☑ Caption track (.srt) · ☑ JSON words file | both |
| Caption format | max chars/line (10–80, default 42), max lines (1–2, default 2), max words/caption (0 = unlimited), min duration (0.5–3 s, default 0.8), max duration (2–10 s, default 6), gap split (ms, default 700), case (as-is/UPPER/lower/Sentence), remove trailing punctuation (off), **Change captions at cuts** (on) | — |
| Presets | "Horizontal 16:9" (42/2), "Vertical 9:16" (20/2), "One word" (1 word), "Subtitles broadcast" (37/2, min 1.0 s) | Horizontal |
| Replace words | opens the dictionary editor (§2.6) | — |
| Glossary prompt | free text (optional) → `initialPrompt` | empty |

### 2.3 Flow
1. **Gather audio:** `host.call('audio.edl', {range, tracks})` builds the `AudioEdl` (clip media paths, source in/out, timeline placement, speed, gain). Nested sequences in the selected tracks are **flattened** recursively by JSX (the source mapping is composed). Clips with `speed ≠ 1` or `reversed` go into `unsupported`, and the UI offers "Use Premiere render for this sequence" (`audio.exportMix` with the bundled preset discovery, §2.7) or "Skip those clips".
2. **Model check:** if the model is missing, open the Models dialog. Never auto-download.
3. **Transcribe:** `helper.transcribe({audio: {kind:'edl', edl}, …, emitPartial: true})`. Partial segments stream into a live preview list ("Transcribing… 43% · ETA 1:12").
4. **Post-process (pure TS, `src/core/transcript/`):** apply the Replace-words dictionary, then split into caption segments (§2.5), then case/punctuation transforms.
5. **Output:**
   * JSON → `<projectDir>/Texther Media/Transcripts/<sequence>-<lang>-<yyyyMMdd-HHmmss>.json` (also cached in `dataDir/transcripts/`).
   * SRT → same folder `.srt` (UTF-8 **with BOM**, CRLF line endings), then `project.importFiles` into bin `Texther/Captions`, then `captions.createTrackFromSrt({startTicks: '0'})` (probe `captionsCreate`; fallback: toast "SRT saved — import via File ▸ Import" plus "Reveal").
6. A **Caption Set** (§2.9, target `caption-track`) is saved with `render` state pointing at the created caption track, so the captions can later be edited in the Caption Editor or through MCP.
7. Toast: "Transcribed 1,284 words (12:03) in 1:41 · [Edit captions] [Open JSON] [Reveal]".

### 2.4 Transcript JSON schema (`texther.transcript` v1) — `src/core/transcript/schema.ts`
```ts
export interface TranscriptJson {
  format: 'texther.transcript'; version: 1;
  createdAt: string;                                  // ISO 8601
  engine: { name: 'whisper.cpp'; version: string; model: ModelId; vad: 'silero-v5.1.2' | null; backend: 'cpu' | 'vulkan' | 'metal'; device?: string };
  language: string; languageProbability?: number; task: 'transcribe' | 'translate';
  source: { kind: 'sequence'; sequenceId: string; sequenceName: string; projectKey: string;
            range: { startSec: number; endSec: number }; tracks: number[]; frameRate: { fps: number; dropFrame: boolean } }
        | { kind: 'file'; path: string };
  durationSec: number;
  words: TranscriptWord[];                            // sorted by start, non-overlapping
  segments: TranscriptSegment[];                      // whisper segments (sentence-ish), NOT caption units
  captions?: CaptionSegment[];                        // present when produced by Transcribe post-processing
}
export interface TranscriptWord { i: number; text: string; start: number; end: number; p: number /*0..1*/; seg: number;
                                  lead?: string /*leading punctuation*/; trail?: string /*trailing punctuation*/; replaced?: string /*original*/ }
export interface TranscriptSegment { i: number; start: number; end: number; text: string; firstWord: number; lastWord: number; noSpeechProb?: number }
export interface CaptionSegment { i: number; start: number; end: number; lines: string[]; firstWord: number; lastWord: number }
```
All times are **seconds from sequence time zero** (not from the range start), rounded to milliseconds. The validator `validateTranscript(x): Result<TranscriptJson>` checks ordering, monotonicity, index consistency and `0 ≤ start ≤ end ≤ durationSec + 1`.

### 2.5 Caption segmentation (`src/core/transcript/segment.ts`)
`segmentCaptions(words, opts, cuts: number[] /*sec*/, frameRate): CaptionSegment[]`. Greedy with look-ahead. Start a new caption when **any** of these is true:
1. Adding the word exceeds `maxCharsPerLine × maxLines` under balanced wrapping, or `maxWords`.
2. `word.end − caption.start > maxDuration`.
3. `word.start − prev.end ≥ gapSplitMs`.
4. **Cut-aware:** a cut time `c` lies in `(prev.end − ε, word.start + ε]`, or inside the word with ≥ 50% of the word after `c` (ε = 1 frame).
5. `prev` ends with `.?!…。？！` and the caption already has ≥ 3 words.

Timing: `start = firstWord.start`, `end = max(lastWord.end, start + minDuration)`, clipped to `next.start − 1 frame` and, if cut-aware, to the next cut. Snap to frames. Line wrapping: balanced (minimise the max line length, prefer a break after a comma or before a conjunction; CJK splits on characters with no spaces; Thai splits on whisper token boundaries). **Language rule plug-ins** (`src/core/transcript/rules/<lang>.ts`) are applied by caption language. Polish, Czech and Slovak forbid a single-letter word at a line or caption end, and Polish also forbids breaks inside abbreviations and number+unit pairs (LOCALIZATION §3.2). Cuts come from the sequence snapshot: the union of clip start/end times on **video** tracks inside the range, deduplicated within 1 frame.

### 2.6 Replace-words dictionary (`dictionaries/replace-words.json`)
```ts
export interface ReplaceRule { id: string; from: string; to: string; mode: 'word' | 'phrase' | 'regex'; caseSensitive: boolean; enabled: boolean }
export interface ReplaceDictionary { version: 1; rules: ReplaceRule[] }
```
Applied to words in order. Phrase rules match consecutive words and merge them into one word, keeping the first start and last end. Regex rules apply per word, with the regex compiled with the `u` flag and validated in the UI. Original text is kept in `replaced`. `to` values of enabled rules are joined (max 200 chars) and prepended to `initialPrompt` to bias recognition. Import/export as CSV (`from,to,mode,caseSensitive`).

### 2.7 Premiere-render fallback (`audio.exportMix`)
Uses `sequence.exportAsMediaDirect(outPath, presetPath, 1 /*in-out*/)`. The preset is a WAV `.epr`. `presetPath` resolution: user setting → a search of Adobe's installed system presets folder for a WAV/Waveform preset (JSX scans `Folder(app.path).parent` preset dirs) → if not found, the feature is disabled with the explanation "Select a WAV export preset (.epr) in Settings ▸ Paths". Non-selected tracks are muted temporarily and restored in `finally`.

### 2.9 Caption Sets & Caption Editor
Every caption output Texther creates (Transcribe → caption track, Animated Captions → MOGRT clips, Reels Captions → raster cards, MCP `create_captions`) is backed by a **Caption Set**. It is the editable source of truth, shared by the UI and AI agents (MCP_INTEGRATION §6).
```ts
// src/core/captionset/model.ts — stored in dataDir/captionsets/<projectKey>/<captionSetId>.json
export interface CaptionSet {
  format: 'texther.captionset'; version: 1;
  id: string; name: string; projectKey: string; sequenceId: string; language: string;
  createdAt: string; updatedAt: string; createdBy: 'user' | `mcp:${string}`;
  source: { transcriptId?: string; parentCaptionSetId?: string /*duplicates/translations*/ };
  format: CaptionFormat;                       // FEATURES §2.2 caption-format fields
  target: 'caption-track' | 'mogrt' | 'raster';
  style: { preset?: string; settings: Record<string, unknown> };
  segments: CaptionSetSegment[];               // sorted, non-overlapping, frame-snapped
  revision: number; history: { revision: number; at: string; by: string; summary: string; ops: CaptionOp[] }[];  // last 50
  render: RenderState | null;                  // MCP_INTEGRATION §6.2
}
export interface CaptionSetSegment { id: string /*stable, 'seg_<base36>'*/; start: number; end: number; text: string /*'\n' = line break*/;
  words?: TranscriptWord[]; speaker?: string; style?: Partial<SegmentStyle> }
```
**Caption Editor** (Transcribe tab, sub-view "Caption sets"): a list of sets for the active sequence (name, language, target, revision, "edited by Claude Code" badge). Opening a set shows a virtualised segment table with timecode in/out (TimecodeField), inline-editable text with a live chars-per-line counter that turns warning-coloured above the limit, and speaker. Row actions: split at the cursor, merge with next, delete, insert after, jump the playhead. Toolbar: find & replace, shift timing, reflow with format rules, restyle/change target, **Render to timeline** (diff render), Export (SRT/VTT/JSON/TXT), Duplicate (e.g. for translation), and Undo/Redo through the revision history. All edits go through `applyOps` (the same code path as MCP). External changes, such as an agent edit while the editor is open, refresh the view. Unsaved local edits trigger a conflict banner: "Reload / Keep mine (re-apply on new revision)".

### 2.10 Edge cases
No audio clips in range → "Nothing to transcribe". Media decode failure (unsupported codec) → the helper returns `DECODE_FAILED` with the path list, and the UI offers the Premiere-render fallback. Very long (> 3 h) → warning about time. Language auto-detect probability < 0.5 → a warning chip "Language uncertain (detected: xx)". GPU init failure → automatic CPU retry, reported in the toast. Sequence changed during the job → the result still goes to the original sequence ID (captured at start). If that sequence is closed, it is reopened via `sequence.open` before the caption track is created.

---

## §3. Animated Captions

### 3.1 Purpose
Turn speech (transcribe) or existing timeline captions into animated `.mogrt` caption clips (styles Box, Highlight, Karaoke, Marker, Hollow, Bounce, Typewriter, Glow, Underline, Pop), with custom saved presets.

### 3.2 Sources
* **Speech:** runs the Transcribe flow (§2.3 steps 1–4) silently with the Transcribe tool's current settings, or uses a cached transcript.
* **Timeline captions:** (probe `captionsRead`) reads caption items of a chosen caption track. Fallback: "Import .srt…". Word timings are interpolated within each caption, proportional to character count (`src/core/captions/interpolate-words.ts`).
* **Texther JSON:** import a `texther.transcript` file.

### 3.3 Controls
Style gallery (animated thumbnails = `assets/mogrt/captions/<style>.webm`), words per page (1–10, default 4), lines (1–2), position (Y%, safe area), font family/size, colours (text, active, box/marker), uppercase, animation speed (0.5–2×), "Pop-in per page" toggle, target track (auto lowest free / pick), "Replace existing Texther captions in range" toggle. **Presets:** save the current settings as `presets/animated-captions/<id>.json` (`AnimatedCaptionPreset = { id, name, style, settings }`), apply, rename, delete, export/import JSON.

### 3.4 MOGRT template contract (`assets/mogrt/captions/*.mogrt`, `assets/mogrt/reels/*.mogrt`)
Templates are authored in After Effects or Premiere by a designer (they are not generated by code). The code validates them with `src/core/library/mogrt-inspect.ts` (jszip reads `definition.json`). A template is **compatible** iff its definition exposes these controls by display name (case-insensitive):

| Control name | Type | Required | Semantics |
|---|---|---|---|
| `TX Text` | Source Text | yes | Full page text, words separated by single spaces, lines by `\r` |
| `TX Active Word` | Slider (0–99) | yes | 0-based index of the active word; Texther writes **hold keyframes** at each word start; −1 = none |
| `TX Word Count` | Slider | no | Number of words on the page |
| `TX Progress` | Slider 0–100 | no | Page progress (Typewriter/Karaoke fill), linear keys at page start/end |
| `TX Text Color`, `TX Active Color`, `TX Accent Color` | Color | no | Colours |
| `TX Font Size` | Slider | no | Size in px at 1080 width |
| `TX Position` | Point | no | Normalised position |
| `TX Speed` | Slider | no | Animation speed multiplier |

`mogrt.setParams` writes static values. `TX Active Word` keys use `param.write` with `interp:'hold'`. Missing optional controls are skipped silently. A missing required control rejects the template with a listing of the reason. **Test fixtures** are generated by `tests/fixtures/make-mogrt.mjs`, which zips a synthetic `definition.json`.

### 3.5 Placement algorithm
Pages come from `buildCards()` (§1.4.1) with `maxWordsPerCard = wordsPerPage`. Each page becomes `mogrt.import` at page start on the target track, with duration = page duration. Then set params and keys. Batched (20 imports per chunk). Existing Texther caption clips are identified by clip name prefix `TX Caption ·`. They are removed first when "Replace existing" is on.

### 3.6 Edge cases
A template with an audio track is placed with audio track `-1` (no audio). Pages shorter than 2 frames are merged with the next page. A missing template file shows "Template missing — reinstall assets".

---

## §4. Manual Animations

### 4.1 Purpose
90+ built-in In / Out / In+Out / Loop animations for text, clips, images, logos and MOGRTs, plus Random mode, Profiles and custom Bézier ease curves.

### 4.2 UI
Category chips (Moves, Effects, Loops, Letters, Outline & Glow, Favourites, Profiles). A grid of animation tiles with animated CSS preview on hover (pure CSS keyframes approximating each recipe, generated from the same recipe data by `src/panel/modules/text-animate/manual/preview-css.ts`). Direction segmented control **In | Out | In+Out**. Duration (frames, 2–120, default 12; In+Out uses the same value for each side). Ease (curve picker → presets or custom Bézier editor, shared with §15). Intensity (0.25–2×, scales distances, angles and amounts). **Random** toggle (randomly picks per clip from the selected categories with a seeded PRNG, seed shown and re-rollable). "Apply to: Selected clips (n)". "Clear Texther animations" (removes keys in the In/Out windows that Texther wrote, tracked by a meta store `cacheDir/anim-meta/<nodeId>.json`).

**Profiles:** a saved combination of `{ in?: {id, frames, ease, intensity}, out?: {…}, loop?: {…} }`, saved to `presets/manual-animations/profiles/<id>.json`, applied with one click, and exposed as SearchBar commands and deep links.

### 4.3 Animation recipe DSL (`src/core/animation/recipe.ts`)
```ts
export type AnimTarget = 'clip' | 'text-mogrt' | 'image' | 'graphic';
export type ChannelId =
  | 'motion.position' | 'motion.scale' | 'motion.scaleWidth' | 'motion.rotation' | 'motion.anchor' | 'opacity.opacity'
  | 'transform.position' | 'transform.scale' | 'transform.skew' | 'transform.rotation' | 'transform.opacity' | 'transform.shutter'
  | `effect:${string}:${string}`                       // effect:<matchName>:<paramDisplayName>
  | `mogrt:${string}`;                                 // mogrt:<TX control name> (Letters / Outline & Glow)
export interface RecipeKey { t: number /*0..1 of animation window*/; v: RecipeValue; ease?: CurveRef }
export type RecipeValue =
  | { rel: number | [number, number] }                 // added to the clip's current value (position in fraction of frame)
  | { mul: number | [number, number] }                 // multiplied with current value (scale, opacity)
  | { abs: number | [number, number] };                // absolute
export interface AnimationRecipe {
  id: string;                                          // 'move.slide-up'
  name: string; category: 'moves' | 'effects' | 'loops' | 'letters' | 'outline-glow';
  kind: 'in' | 'out' | 'loop' | 'both';                // 'both' = definable as In; Out is auto-mirrored (time-reversed)
  targets: AnimTarget[]; requiresEffects?: string[] /*matchNames to add if absent*/; requiresMogrtControls?: string[];
  channels: { channel: ChannelId; keys: RecipeKey[] }[];
  loopPeriodFrames?: number;                           // loops: keys repeat across the whole clip
  intensityScales: ('rel' | 'mul' | 'abs')[];          // which value kinds Intensity scales
}
export function compileRecipe(r: AnimationRecipe, o: { direction: 'in' | 'out'; frames: number; ease?: CurveRef; intensity: number;
  clip: ClipTiming; current: CurrentValues; frameRate: FrameRate }): ParamWriteOp[];
```
`compileRecipe` resolves channels to `ParamRef`s via the clip's component list (adding required effects first via `effect.add`), produces keyframes at absolute ticks inside `[clip.start, clip.start + frames)` (In) or `(clip.end − frames, clip.end]` (Out), and **bakes** any non-linear ease into linear keys (§15.3). Out = In recipe time-reversed and mirrored (`t → 1 − t`). Loops repeat until the clip end, with an optional ping-pong.

### 4.4 Built-in catalogue (90) — `src/core/animation/catalog/*.ts`
Every entry below is In-capable. Out is mirrored unless noted. ✳ = needs a Texther text MOGRT (Letters / Outline & Glow controls); these are hidden for incompatible targets. Effect-based recipes add the named effect (by matchName table in `src/core/premiere/effect-names.ts`).

* **Moves (24):** fade-slide-up, slide-up, slide-down, slide-left, slide-right, rise, drop, push-left, push-right, pop, zoom-in, zoom-out, grow, shrink, spin-in, swing-top, flip-x, flip-y, bounce-up, bounce-down, elastic-scale, whip-left (Transform + shutter), whip-right, diagonal-tl.
* **Effects (20):** fade, blur-in (Gaussian Blur), focus-pull, glitch-jitter, flash (Brightness & Contrast), wipe-left (Linear Wipe), wipe-right, wipe-up, wipe-down, clip-reveal (Crop from centre), split-reveal-h, split-reveal-v, desaturate-in (Tint amount), pixelate (Mosaic), ripple (Wave Warp), shake-in, ghost-flicker, stretch-x, exposure-flash, crop-slide.
* **Loops (16):** pulse, breathe, float, wiggle (seeded noise, baked), shake-loop, spin-loop, swing-loop, bob, heartbeat, flicker, jelly, orbit, drift, tilt, blink, glow-pulse ✳.
* **Letters (16) ✳:** typewriter, letter-fade, letter-rise, letter-drop, letter-pop, letter-blur, letter-spin, letter-wave, letter-scramble, word-fade, word-rise, word-pop, line-slide, cascade, random-letters, reveal-mask. They drive `mogrt:TX Letter Progress` (0→100) and `mogrt:TX Letter Style` (enum index) on Texther text templates `assets/mogrt/text/*.mogrt`.
* **Outline & Glow (14) ✳/effects:** outline-draw ✳, outline-pulse ✳, outline-fade ✳, stroke-grow ✳, glow-in (Alpha Glow, probe), glow-out, neon-flicker, shadow-drop (Drop Shadow distance), shadow-lift, long-shadow, halo ✳, edge-light ✳, soft-glow-loop, underline-draw ✳.

Concrete keyframe values for each recipe are defined in the catalogue files and unit-tested (snapshot of `compileRecipe` output for a reference clip). The recipe data and the hover CSS share one source.

### 4.5 Edge cases
Clip shorter than In+Out frames → both windows are scaled to ≤ 45% of the clip each, with a warning chip. A clip that already has keys in the window → ask "Replace / Merge / Skip". Adjustment layers support only Transform-channel recipes. Audio clips are ignored. A missing effect (localised Premiere, matchName unsupported) skips the recipe for that clip and lists it in the toast.

---

## GROUP 2 — WORKFLOW

## §5. Animations Library

### 5.1 Content & catalogue
`assets/library/catalog.json` (validated by `src/core/library/catalog.ts`):
```ts
export interface LibraryCatalog { version: 1; categories: { id: LibraryCategoryId; name: string; subcategories?: { id: string; name: string }[] }[]; items: LibraryItem[] }
export type LibraryCategoryId = 'transitions' | 'text' | 'basic' | 'message' | 'social-media' | 'timer' | 'counter'
  | 'highlight' | 'video-effects' | 'liquid-glass' | 'camera-3d' | 'logo-3d';
export interface LibraryItem {
  id: string; category: LibraryCategoryId; subcategory?: string; name: string; tags: string[];
  kind: 'mogrt' | 'transition-mogrt' | 'preset' | 'media';
  file: string;                    // relative to assets/library/
  preview: { poster: string; video?: string /*webm, ≤ 2 MB, 320 px*/ };
  aspect: '16:9' | '9:16' | '1:1' | '4:5' | 'any'; durationSec: number;
  editable?: { textParams: string[]; colorParams: string[]; fontParams: string[] };
}
```
The repository ships the catalogue schema, an empty `items` array, and a `tools/library-add.mjs` helper that registers a designer-authored `.mogrt` (it reads definition.json, fills `editable`, generates the poster from the MOGRT thumbnail). Tests use synthetic fixtures. The UI must look complete with 0 items ("Library is empty — add packs") as well as with 500+ items (virtualised grid).

### 5.2 UI (Browse mode)
Category sidebar or chips, search field (fuzzy over name and tags), aspect filter, a **virtualised grid** (`@tanstack/virtual-core`; tiles 112–160 px, responsive columns). **Hover preview:** after 150 ms of hover, the poster `<img>` is swapped for a muted looping `<video>` (only one video plays at a time; disabled by `ui.hoverPreviews`). **Double-click** inserts at the playhead. **Drag to timeline:** CEP cannot drop onto Premiere's timeline natively, so the drag uses an HTML5 drag image and a drop target overlay "Release over the panel's Insert bar" in v1; the timeline drop is a stretch goal behind the probe (see PLAN risk R7). Star toggles a favourite. Right-click: Insert at playhead / Insert on track… / Copy deep link / Reveal file.

**Insert rules:** a MOGRT is placed at the playhead on the lowest video track free for its duration (new track if needed). A **transition MOGRT** is centred on the edit point nearest the playhead (within 1 s) on the track of the selected clip, else the topmost occupied track at the playhead, on the track **above** it. Its duration is the item's duration.

### 5.3 Edit mode (bulk edit MOGRTs on the timeline)
`Browse | Edit` toggle. Edit mode lists MOGRT clips in the active sequence (`sequence.snapshot` with `isMogrt`), grouped by template name, with checkboxes. The right side shows a merged parameter form for the checked clips: text params (one field per text param — a value is written to all clips; "Find & replace in text" option), font param (family picker), colour params (colour pickers). Apply writes via `mogrt.setParams`, batched. **Edit presets:** save the current form as `presets/library-edit/<id>.json` and apply it to other selections.

### 5.4 Favourites
`favorites.json` is shared with the SearchBar. The Favourites category shows all `kind:'library' | 'animation'` favourites.

## §6. User Library

### 6.1 Index
```ts
export interface UserLibraryIndex { version: 1; folders: UserFolder[]; items: UserLibraryItem[] }
export interface UserFolder { id: string; name: string; parentId: string | null; color?: string }
export interface UserLibraryItem {
  id: string; folderId: string | null; name: string; tags: string[]; addedAt: string;
  kind: 'mogrt' | 'video' | 'audio' | 'sfx' | 'image' | 'prproj-sequence';
  path: string;                                  // absolute (or library-relative when copied)
  copied: boolean;                               // copied into dataDir/library/items
  meta: { durationSec?: number; width?: number; height?: number; sizeBytes: number; hash?: string /*sha1 first 4 MB*/;
          prproj?: { sequenceName: string; sequenceId: string } };
  thumb?: string;                                // cached poster path
}
```

### 6.2 Features
* **Add** via "Add files…" / "Add folder…" (`window.cep.fs.showOpenDialogEx`, multi-select). Drag & drop from the OS is used when `DataTransfer` exposes paths (CEP/Chromium `File.path`, probe at runtime). Options: link in place (default) or copy into the library.
* **Kinds detected** by extension: `.mogrt`, video (`mp4 mov mxf avi mkv webm m4v`), audio (`wav mp3 aif aiff m4a flac ogg`; files in a folder tagged "SFX" or shorter than 10 s → `sfx`), image (`png jpg jpeg gif webp tif tiff psd svg`), `.prproj`.
* **`.prproj` sequence import:** parse the gzip XML with `pako` (`src/core/library/prproj.ts`: stream-inflate, SAX-like scan for `<Sequence ObjectUID=…>` / `<Name>`) to list sequences. The user picks a sequence, which is added as a `prproj-sequence` item. Insert = `app.project.importSequences(path, [sequenceId])` then place the resulting sequence as a nest at the playhead (option: "Import only").
* **Thumbnails:** video and images via helper `media/frame` (cached in `cacheDir/thumbs/<hash>.png`); audio gets a waveform via helper peaks rendered to a canvas and cached; MOGRT uses its embedded thumbnail via jszip.
* **ON TIMELINE badge:** for items whose path matches project items used in the active sequence (`project.findItems` + `project.itemUsage`), refreshed on sequence change and on demand.
* **Audio preview:** click ▶ to play through an HTML `<audio>` element (file URL), with a scrubbable mini-waveform.
* Unlimited items (virtualised list/grid). Folder tree with drag-to-move, rename, colour, delete (removes the index entry; deletes copied files only after confirmation).
* **Missing files:** greyed out with "Relink…".

## §7. SearchBar (Command Palette + Shortcuts + Macros)

### 7.1 Popup
Opened by the global hotkey (helper → background → `requestOpenExtension('com.texther.premiere.searchbar')` + bus `searchbar.open`), by deep link, or by the panel button. It is a 560×420 CEP `Modeless` window (minimal chrome; the host may draw a title bar), centred on the Premiere main window (fallback: screen centre) and focused on open. It closes on `Esc`, on blur (setting), or after running a command (unless `Shift+Enter`).

Layout: a query field with a category pill, a result list (virtualised, 36 px rows: icon, title, subtitle/category, shortcut hint, favourite star), and a footer with key hints. An empty query shows Favourites, then Recent (last 20), then Suggested.

**Prefix filters:** `>` Premiere/Texther commands, `@` video/audio effects, `~` transitions, `$` presets, `/` library and animations, `#` macros. `Tab` cycles categories.

### 7.2 Index sources (`src/core/search/sources/*.ts`)
| Source | Origin | Refresh |
|---|---|---|
| Premiere commands | `src/core/search/data/premiere-commands.ts` — built-in catalogue (below) | static |
| Video/Audio effects, transitions (incl. VST/VST3/AU) | `effect.list` (QE `getVideoEffectList/getAudioEffectList/getVideoTransitionList/getAudioTransitionList`) | on popup open if older than 10 min, and from Settings |
| `.prfpset` presets | parse Premiere's `Effect Presets and Custom Items.prfpset` (XML) in `Documents/Adobe/Premiere Pro/<ver>/Profile-*/` (path discovered by JSX `Folder.myDocuments`) | file mtime watch |
| Texther animations, profiles | animation catalogue + profiles | static + store change |
| Library and User Library items | catalogue + index | store change |
| Macros | `macros/*.txmacro` | store change |
| Texther tool commands | `ToolModule.commands` | static |

**Built-in Premiere command catalogue** (each `CommandDescriptor` has an `impl` tier: `jsx` = executed via HostApi; `cs` = TX_ControlSurface command if available; `kys` = keystroke from the user's active `.kys` shortcut file via helper; the first available tier runs):
`tx.clip.razorAll` (razor all unlocked tracks at the playhead, jsx/QE), `tx.clip.razorSelected`, `tx.clip.rippleDeleteAtPlayhead`, `tx.clip.toggleEnable`, `tx.clip.unlink` (kys), `tx.clip.link` (kys), `tx.clip.nest` (cs/kys), `tx.clip.scaleToFrame` (jsx: compute Motion scale), `tx.clip.fillFrame` (jsx), `tx.clip.resetMotion` (jsx), `tx.clip.addDefaultVideoTransition` (kys), `tx.clip.addDefaultAudioTransition` (kys), `tx.clip.speedDuration` (kys), `tx.clip.selectAtPlayhead` (jsx), `tx.clip.duplicateUp` (jsx: place same item on the track above), `tx.marker.add` (jsx), `tx.marker.addWithNote` (jsx + prompt), `tx.seq.setInAtPlayhead` (jsx), `tx.seq.setOutAtPlayhead` (jsx), `tx.seq.clearInOut` (jsx), `tx.seq.goToIn`, `tx.seq.goToOut`, `tx.seq.nextEdit` (jsx: computed from snapshot), `tx.seq.prevEdit`, `tx.seq.duplicate` (jsx clone), `tx.seq.renderInOut` (kys), `tx.seq.exportFrame` (jsx QE `exportFramePng` → file in `Texther Media/Frames`, import option), `tx.seq.addVideoTrack`, `tx.seq.addAudioTrack` (jsx QE), `tx.seq.toggleTrackLockAll` (kys), `tx.project.save` (jsx), `tx.project.newBin` (jsx), `tx.app.openTexther` (open panel), plus one command per Texther tool action (e.g., `tx.tool.cut-silence.analyze`, `tx.tool.paste-image.run`, `tx.tool.timer.toggle`, `tx.tool.zoom.applyLast`, `tx.tool.animator.open`).

**Applying effects/transitions/presets:** effects are added to the selected clips (`effect.add`). If no selection, the clip under the playhead on the topmost unlocked track that has a clip is used. Transitions use `transition.add` at the edit nearest the playhead (video transition → topmost video clip boundary; audio → A1 boundary), duration = sequence default (1 s) or the user setting. Presets (`.prfpset`): **(best effort)** parse the preset XML, add each contained effect by matchName and write the scalar param values that are mappable. Non-mappable params are reported in a toast ("Preset partially applied: 2 params unsupported"). Presets with keyframes write them as keys relative to clip start.

### 7.3 Ranking (`src/core/search/rank.ts`)
`score = fuzzy(query, title) × 1.0 + fuzzy(query, keywords) × 0.6 + fuzzy(query, subtitle) × 0.3 + favouriteBoost (0.5) + log2(1 + useCount) × 0.15 + recencyBoost (0.3 × e^(−Δdays/7))`. Fuzzy is subsequence matching with bonuses for consecutive characters, word starts, camelCase boundaries and the first character. It is case- and diacritic-insensitive, with a minimum threshold of 0.2 × query length. Ties are broken alphabetically. Usage stats live in `dataDir/search-stats.json` (count, lastUsed per id). Performance target: < 8 ms per keystroke over 5,000 entries (benchmark test).

### 7.4 Custom global hotkeys (Search tab ▸ Shortcuts)
A table of bindings `{ id: commandId | 'macro:<id>' | 'animation:<id>' | 'profile:<id>', accelerator, scope }`. The record field captures the next key chord. Conflicts are checked against other Texther bindings and the known Premiere defaults list (warn only), and rejected for OS-reserved chords (`Ctrl+Alt+Del`, `Cmd+Tab`, `Cmd+Space` (Spotlight) → warning). Saved to `settings.hotkeys.bindings` and pushed to the helper (`PUT /v1/hotkeys`). Scope `premiere-foreground` (default) means the helper registers the OS hotkey only while Premiere is the foreground app, so other apps are unaffected.

### 7.5 Deep links (Search tab ▸ Deep links)
Every command, macro, animation, profile and library item has "Copy texther:// link". A help box explains Stream Deck use ("Website" action with the link, or "System ▸ Open"). The route table is in ARCHITECTURE §7.6.

### 7.6 Macro Builder & `.txmacro`
Visual editor: a vertical list of step cards with a drag handle, step type icon, summary, enable toggle and ⋯ menu (duplicate, delete, "run from here"). "+ Add step" opens a picker of step types. The selected step's config form shows on the right (stacked below on narrow panels). The toolbar has Name, Icon, Hotkey, Test run (step-by-step highlight, stops on error with the message shown on the card), Export, Import, and Copy deep link.

```ts
// src/core/macros/schema.ts — file extension .txmacro, UTF-8 JSON, MIME application/vnd.texther.macro+json
export interface TxMacro {
  format: 'texther.macro'; version: 1;
  id: string;                         // uuid v4
  name: string; description?: string; icon?: IconName; color?: string;
  createdAt: string; updatedAt: string; appVersion: string;
  hotkey?: string;                    // accelerator (not exported unless includeHotkey)
  steps: MacroStep[];
}
export type MacroStep = { id: string; enabled: boolean; onError: 'stop' | 'continue'; note?: string } & (
  | { type: 'command'; commandId: string; args?: Record<string, unknown> }
  | { type: 'effect'; effect: { kind: 'video' | 'audio'; matchName?: string; name: string }; target: 'selection' | 'playhead-clip' }
  | { type: 'transition'; transition: { kind: 'video' | 'audio'; matchName?: string; name: string }; at: 'start' | 'end' | 'both'; durationFrames?: number }
  | { type: 'preset'; presetName: string; presetFile?: string }
  | { type: 'animation'; animationId: string; direction: 'in' | 'out' | 'both'; frames: number; ease?: CurveRef; intensity?: number }
  | { type: 'profile'; profileId: string }
  | { type: 'library'; itemId: string; at: 'playhead' }
  | { type: 'param'; component: string /*matchName*/; param: string; value: ParamValue; target: 'selection' }
  | { type: 'playhead'; mode: 'absolute' | 'relative' | 'nextEdit' | 'prevEdit' | 'in' | 'out'; frames?: number }
  | { type: 'keystroke'; accelerator: string }
  | { type: 'delay'; ms: number /*0..10000*/ }
  | { type: 'macro'; macroId: string }                     // nested; recursion depth ≤ 4, cycle detection at validate time
  | { type: 'tool'; toolId: ToolId; action: string; args?: Record<string, unknown> }
);
export function validateMacro(x: unknown, ctx: { knownCommands: Set<string>; macros: Map<string, TxMacro> }): Result<TxMacro, MacroIssue[]>;
export async function runMacro(m: TxMacro, ctx: CommandContext, hooks: { onStep(i: number, s: 'running' | 'ok' | 'error' | 'skipped', err?: string): void; signal: AbortSignal }): Promise<MacroRunReport>;
```
Import: validate. Unknown `commandId`s and effects are kept but flagged ("Missing on this machine"). On an id collision: Replace / Keep both (new id) / Cancel. Export lets you choose "include hotkey". The file name is the slugified name + `.txmacro`.

---

## §8. Cut Silence

### 8.1 Controls
Analyze tracks (audio checklist, default = unmuted tracks), range (Whole / In–Out / Selected clips), threshold (Auto ✓ / manual −70…−20 dB slider), minimum silence (100–3000 ms, default 500), padding before speech (0–500 ms, default 120) and after speech (0–800 ms, default 180), **Breaths** (off / detect → action: cut | lower −12 dB (volume keys) | mark only), keep pauses shorter than (ms, default 0), output mode **Ripple delete** (default) / **Disable segments** / **Markers only**, ☑ Work on a copy (default on, suffix ` (Texther cut)`), ☑ Cut across all tracks (default on: video + all audio tracks stay in sync).

### 8.2 Flow
1. `audio.edl` → `helper.silence({…, detectBreaths, useVad: true})`.
2. **Preview:** a waveform (envelope dB) with shaded silence (red) and breath (blue) regions after padding, zoomable. Clicking a region jumps the playhead. Each region can be toggled keep/cut by clicking it. A summary shows "37 cuts · removes 2:41 (22%) · new length 9:22". Changing threshold, min or padding re-plans **instantly in TS** from the cached envelope (`src/core/silence/plan.ts`: `rangesFromEnvelope(envelope, thresholdDb, minSilenceMs)`). The helper recomputes only if breath/VAD parameters change.
3. **Apply:** if "copy", `sequence.clone` then open it. `planCuts()` gives frame-snapped tick ranges. `clip.removeRanges({ranges, tracks: 'all', ripple: true})`. JSX razors every unlocked track at each boundary (QE `razor`), then deletes the segments **from the end to the start** with ripple. Markers-only mode creates red markers named `Silence 0.82s`. Disable mode razors and sets `disabled=true` (probe; fallback: mute clips by volume keys).
4. Toast: "Removed 37 silences (2:41) · [Undo = delete copy] [Open original]".

```ts
// src/core/silence/plan.ts
export interface CutPlanOptions { paddingBeforeMs: number; paddingAfterMs: number; minCutMs: number /*after padding, default 100*/;
  keepShorterThanMs: number; breathAction: 'cut' | 'lower' | 'mark'; frameRate: FrameRate; range: TimeSpanSec }
export interface CutPlan { cuts: TimeSpanSec[]; lowered: TimeSpanSec[]; marks: TimeSpanSec[]; removedSec: number; newDurationSec: number }
export function planCuts(r: SilenceResult['ranges'], o: CutPlanOptions): CutPlan;
```
Rules: a silence `[s, e]` becomes a cut `[s + paddingAfterMs, e − paddingBeforeMs]` (padding keeps speech tails and attacks). Drop it if it is shorter than `minCutMs`. Clamp to the range. Merge cuts closer than 1 frame. Snap the start **up** and the end **down** to frames, so speech is never cut.

### 8.3 Edge cases
Locked tracks + "all tracks" → a dialog: "Unlock / Skip locked tracks (may desync) / Cancel". No silence found → toast with the noise floor and a suggested threshold. Range shorter than 1 s → disabled. Multicam or nested clips are cut as nest items, never flattened. More than 2,000 cuts → confirm.

## §9. Auto Censor

### 9.1 Flow
1. **Transcribe** (re-uses a cached transcript of the same sequence/range/tracks if newer than the sequence's last change, otherwise runs §2.3 steps 1–4).
2. **Detect:** `src/core/censor/match.ts` matches words against the selected languages' lists plus the custom list.
3. **Review list:** rows show `☑ word · timecode · context ("…you ___ idiot…")`, with buttons **Prev / Next** (`[` / `]` keys when focused) that move the playhead to `word.start − 1.0 s` and, if `qe.startPlayback` exists (probe), play for 2.5 s. Select all / none / per-word. Manual add: "Censor word at playhead" (uses the transcript word under the playhead) or a selected time range.
4. **Apply** with the chosen method and sound.

### 9.2 Controls
Languages (multi-select from 46 + "transcript language" auto), custom words (`dictionaries/censor-custom.json`: `{ version:1, words: { text: string; mode: 'exact' | 'prefix' | 'contains' }[], allow: string[] }`), padding (0–200 ms, default 40), **Method:** Volume dip (default; ramp 10 ms; level −∞ or −40 dB) | Cut & disable (razor audio clips at boundaries and set `disabled`; fallback: cut & volume −∞), **Sound:** Beep (1 kHz sine, −14 dBFS) | Custom SFX (file picker; trimmed to the word length, or looped if shorter) | Silence, **Affect tracks:** selected audio tracks (default: the transcribed tracks), ☑ Also blur mouth? — *out of scope v1* (not shown).

### 9.3 Matching (`src/core/censor/`)
* Normalise: NFKC → lowercase (locale-aware for `tr`, `az`) → strip leading/trailing punctuation → optional diacritic folding (per-language flag; on for en/es/fr/pt/de, off for vi/pl, where diacritics carry meaning) → leetspeak map (`@→a 4→a 3→e 1→i !→i 0→o $→s 5→s 7→t`) applied only to tokens containing at least one letter.
* List entry syntax (`assets/profanity/<lang>.txt`, one per line, UTF-8): `word` (exact), `word*` (prefix), `*word*` (contains, min 4 chars), `two words` (phrase over consecutive transcript words), `# comment`. Allow-list (`allow`) overrides (e.g., "Scunthorpe" problem: `*cunt*` won't match allowed words).
* CJK/Thai lists: contains-matching on the word text (whisper words are often multi-character).
* Output: `CensorHit { wordIds: number[]; start: number; end: number; term: string; lang: string }`, sorted and merged when within 50 ms.

**46 languages** (registry `src/core/censor/data/languages.ts`): `en es fr de it pt nl pl ru uk cs sk sl hr sr bs bg ro hu el tr ar fa he hi ur bn ta te mr th vi id ms tl zh ja ko sv no da fi et lv lt ca`. Lists are sourced by `scripts/fetch-profanity-lists.py` from LDNOOBW (CC BY 4.0, pinned commit, SHA-256 checked) where available. The remaining languages ship a starter list curated by contributors (file present, may be short). Every list file starts with a header comment stating its source and licence. The UI shows a "community list" badge for non-upstream lists. A test asserts that 46 registry entries exist, each with a file and header.

### 9.4 Apply details
* **Single consolidated track:** all beeps/SFX go to one audio track named `Texther Censor` (rename attempt via `track.name`, probe; the track index is remembered in sequence-scoped metadata `cacheDir/seq-meta/<sequenceId>.json`). If none exists, the lowest audio track that is completely free over all hit ranges is used, otherwise a new audio track is added.
* **Beep source:** `beep-1k.wav` (10 s, 48 kHz, 16-bit, generated by `src/core/audio/wav.ts` once into `<mediaFolder>/Censor/`) or `.txsynth` tone when TextherImporter is present. Placed per hit and trimmed to the hit duration with `clip.setProps({endTicks})`.
* **Volume dip:** for each affected audio clip overlapping a hit, add 4 keys on the `Volume ▸ Level` param: `start−ramp` (current level), `start` (min), `end` (min), `end+ramp` (current). The level value conversion is `v = 10^((dB − 15) / 20)` and −∞ → `0` **(probe: confirm the mapping; it is centralised in `src/core/premiere/volume.ts`)**.
* A Texther undo entry stores the created clips and the pre-existing keys of the touched params.

### 9.5 Edge cases
No hits → toast. A hit overlapping a cut between clips → keys are applied to both clips. Hits closer than 2× ramp are merged. A transcript language not among the 46 → only custom words apply (with a notice).

## §10. Paste Image

### 10.1 Behaviour
1. **Trigger:** the Paste button, a SearchBar command, a deep link, **Smart Ctrl+V (Windows)** or **Ctrl+Cmd+V (macOS)**.
2. `helper.clipboardImage(dir = <mediaFolder>/Pastes, basename = 'paste-<yyyyMMdd-HHmmss>')` writes a PNG (alpha preserved when the clipboard has it: `CF_DIBV5` / `PNG` registered format / `public.png`; otherwise RGB). If there is no image: toast "Clipboard has no image".
3. `project.importFiles([path], 'Texther/Pastes')`.
4. **Placement:** time = playhead. Duration = `tools.paste-image.durationSec` (default 5 s; or the still default if the setting is 0). Track = **the lowest unlocked video track with no clip overlapping `[t, t + d)`** (`src/core/paste/track-alloc.ts`). If none, `sequence.addTracks({video: 1})` and use the new top track. Place with `clip.place(mode:'overwrite')` — safe because the range is free, so nothing is ever overwritten.
5. **Fit:** None / Fit (default) / Fill, computed from the image px vs the sequence frame → Motion.Scale. Optional "Centre at playhead position" only.
6. Select the new clip. Toast "Pasted image 1280×720 on V3".

### 10.2 Smart Ctrl+V (Windows)
The helper installs a `WH_KEYBOARD_LL` hook **only while** `Adobe Premiere Pro.exe` is foreground and `smartPasteWin` is enabled. On `Ctrl+V` keydown (no Alt/Shift/Win), it swallows the key and emits `paste.request` **iff**: (a) the clipboard has an image format (`CF_DIB`, `CF_DIBV5`, `PNG`, `image/png`), (b) it has **no** `CF_UNICODETEXT` or `CF_HDROP` (file copies are left to Premiere), and (c) the focused UI element (UI Automation `GetFocusedElement`) is **not** an Edit/Document control (text fields keep normal paste). Otherwise the key passes through untouched. The hook callback must return within 1 ms: it decides from cached clipboard state, which is updated via `AddClipboardFormatListener`, plus a cached focus check refreshed by a 100 ms UIA timer while Premiere is foreground.

### 10.3 macOS
`Ctrl+Cmd+V` is registered with the Carbon `RegisterEventHotKey` (no Accessibility needed) while Premiere is frontmost. `Cmd+V` interception is **not** done on macOS (it would need an event tap plus Accessibility, and is fragile).

## §11. Timer

### 11.1 Data model (`timer/db.json`, `src/core/timer/model.ts`)
```ts
export interface TimerDb {
  version: 1;
  clients: { id: string; name: string; color: string; defaultRate?: Rate; archived: boolean }[];
  categories: { id: string; name: string; color: string }[];
  tags: { id: string; name: string }[];
  projects: TimerProject[];
  sessions: TimerSession[];               // current year; older moved to timer/archive/<yyyy>.json
  settings: { idleTimeoutMin: number /*5*/; countOtherAdobeApps: boolean /*true*/; mergeGapSec: number /*60*/;
              roundingMin: 0 | 1 | 5 | 6 | 10 | 15 | 30; weekStart: 'mon' | 'sun'; defaultCurrency: CurrencyCode };
}
export interface Rate { amount: number; currency: CurrencyCode; per: 'hour' | 'day' | 'fixed' }
export interface TimerProject { key: string /*projectKey*/; name: string; path: string; clientId?: string; categoryId?: string;
  tagIds: string[]; rate?: Rate; budgetHours?: number; archived: boolean; createdAt: string }
export interface TimerSession { id: string; projectKey: string; start: string; end: string; app: AdobeAppId;
  source: 'auto' | 'manual'; billable: boolean; note?: string }
```

### 11.2 Automatic tracking
* **Active** iff Premiere has a saved project open (`project.info`), the focused app (helper `focus.changed`) is Premiere, or another Adobe app when `countOtherAdobeApps` is on, and the user is not idle (`FocusInfo.idleSec < idleTimeoutMin × 60`). The helper adds `idleSec` to `FocusInfo`: `GetLastInputInfo` / `CGEventSourceSecondsSinceLastEventType`.
* Time from other Adobe apps is attributed to the **last active Premiere project**.
* The background extension runs the tracker state machine (`src/core/timer/tracker.ts`, pure, ticks every 5 s from `clock`). It opens a session on activation, extends `end` on each tick, and closes it on deactivation. Sessions in the same project and app separated by less than `mergeGapSec` are merged. It persists every 30 s and on close, so a crash loses at most 30 s.
* **Without the helper**, focus is inferred from CEP (Premiere window activation events `com.adobe.csxs.events.ApplicationActivate/Deactivate`). Other Adobe apps are then not detected, and a UI hint says so.
* A project file renamed or moved (same `documentID`) → offer to merge with the old key.

### 11.3 UI
Header: current project, live elapsed today/total, ▶/⏸ (manual override pause), app icon of the current source. Tabs: **Today** (timeline bar of sessions coloured by app), **Projects** (table: name, client, category, tags, total, billable, earnings, budget progress, archive), **Clients**, **Reports**, **Settings**. Manual session add/edit/delete. **Rates:** per project or client, 54 currencies (`src/core/timer/currencies.ts`: `USD EUR GBP JPY CNY CHF CAD AUD NZD SEK NOK DKK PLN CZK HUF RON BGN ISK TRY RUB UAH ILS AED SAR QAR KWD EGP ZAR NGN KES MAD INR PKR BDT LKR IDR MYR SGD THB VND PHP KRW TWD HKD MXN BRL ARS CLP COP PEN UYU GEL KZT RSD`), formatted with `Intl.NumberFormat`. There is no currency conversion (no network); totals are grouped per currency. **Streamer mode:** hides earnings, rates, client names and project paths (shown as `•••`), toggled from the header eye icon.

### 11.4 Reports
Filters: date range (presets: today, this week, last week, this month, last month, custom), clients, projects, categories, tags, billable. Group by day / project / client / category / app. Exports: **CSV** (`date,start,end,durationMin,project,client,category,tags,app,billable,rate,currency,earnings,note`, RFC 4180 quoting, UTF-8 BOM) and **JSON** (`{ format:'texther.timer-report', version:1, filters, rows, totals }`). Saved through `cep.fs.showSaveDialogEx`. **Archive:** archived projects and clients are hidden from pickers. Sessions older than the current year move to the archive file at the first start of a new year.

## §12. Notes

### 12.1 Model (`notes/<projectKey>.json`)
```ts
export interface NotebookSet { version: 1; projectKey: string; documentId?: string; notebooks: Notebook[]; activeId: string }
export interface Notebook { id: string; name: string; color: MarkerColor; sequenceId?: string /*bound sequence; default active*/; notes: Note[] }
export interface Note { id: string; text: string; done: boolean; createdAt: string; updatedAt: string;
  tcSec?: number; endSec?: number;                 // point or range
  markerGuid?: string; source: 'manual' | 'feedback' | 'marker'; author?: string }
export type MarkerColor = 'green' | 'red' | 'purple' | 'orange' | 'yellow' | 'white' | 'blue' | 'cyan';  // Premiere marker colour indices 0..7
```

### 12.2 UI & flows
* Notebook tabs (add, rename, colour, delete, bind to sequence). The note list has a checkbox, a timecode chip (click → playhead jump), text (inline edit, multi-line) and a ⋯ menu. Filters: all / open / done. Search.
* **Add note at playhead** (`Ctrl+Enter` in the composer) → a note with `tcSec` = playhead.
* **Paste feedback wall:** a large textarea "Paste client feedback…" → **Extract** → a preview table of detected items `{ timecode/range, text, confidence }` with editable rows and checkboxes → **Add N notes** (+ markers).
* **Marker sync (two-way):**
  * Push: each note with a timecode creates/updates a sequence marker. `name` = first 60 chars of the note, `comments` = full text + `\n[texther:<noteId>]`, colour = the notebook colour, duration = range length.
  * Pull: every 3 s while visible and on panel focus, `marker.list` is diffed with notes (`src/core/notes/sync.ts`: `diffMarkers(notes, markers) → { create, update, remove, importCandidates }`). A marker tagged `[texther:id]` that was moved or edited in Premiere updates the note. A deleted marker unlinks the note (with an option "Delete notes whose markers were deleted"). Untagged markers appear as "Import 4 markers as notes".
  * Conflict: the newer `updatedAt` wins. Markers carry no timestamps, so a change detected on pull counts as "now".

### 12.3 Timestamp extraction (`src/core/notes/extract.ts`)
`extractFeedback(text: string, opts: { languages: LangCode[] | 'auto'; fps: number; sequenceDurationSec?: number }): FeedbackItem[]`.

1. Normalise digits (Arabic-Indic, Persian, Devanagari, full-width → ASCII), unify dashes (`–—−` → `-`), and normalise whitespace.
2. Split into candidate items by line. Lines without a timestamp attach to the previous item (continuation), unless the item starts with a bullet or number marker.
3. Patterns (ordered, longest match wins):
   * `H:MM:SS(:FF|;FF|.mmm)?`, `M:SS(.mmm)?`, `MM:SS:FF` (disambiguated: 3 colon groups with the last group < fps → frames)
   * ranges `A - B`, `A to B`, `from A to B`, `A–B` with localised connectors
   * unit forms `1h2m3s`, `2m05s`, `1:20min`, `90s`, and word forms `1 min 23 sec`, `at 2 minutes 5 seconds` using the language table below
   * dotted forms `1.23` **only** when preceded by an "at"-word or `@`
4. Validate: seconds and minutes < 60; skip a timestamp beyond `sequenceDurationSec + 5 s` (it is likely a date or price) with low confidence.
5. Text = the line with the timestamp tokens removed and leading `- : —` trimmed.

**27 languages** unit vocabulary (`src/core/notes/data/time-words.ts`; tokens are case-insensitive and `|`-separated; connectors are for ranges):

| Lang | hour | minute | second | "at" words | range connectors |
|---|---|---|---|---|---|
| en | hour\|hours\|hr\|hrs\|h | minute\|minutes\|min\|mins\|m | second\|seconds\|sec\|secs\|s | at\|@\|around | to\|until\|through |
| es | hora\|horas\|h | minuto\|minutos\|min | segundo\|segundos\|seg\|s | en\|al\|a los | a\|hasta |
| fr | heure\|heures\|h | minute\|minutes\|min | seconde\|secondes\|sec\|s | à\|vers | à\|jusqu'à |
| de | stunde\|stunden\|std\|h | minute\|minuten\|min | sekunde\|sekunden\|sek\|s | bei\|um\|ab | bis |
| it | ora\|ore\|h | minuto\|minuti\|min | secondo\|secondi\|sec\|s | a\|al\|verso | a\|fino a |
| pt | hora\|horas\|h | minuto\|minutos\|min | segundo\|segundos\|seg\|s | em\|aos\|no | a\|até |
| nl | uur\|u | minuut\|minuten\|min | seconde\|seconden\|sec\|s | bij\|op\|rond | tot |
| pl | godzina\|godziny\|godz\|h | minuta\|minuty\|minut\|min | sekunda\|sekundy\|sekund\|sek\|s | w\|na\|około\|przy | do |
| ru | час\|часа\|часов\|ч | минута\|минуты\|минут\|мин | секунда\|секунды\|секунд\|сек\|с | на\|в\|около | до\|по |
| uk | година\|години\|годин\|год | хвилина\|хвилини\|хвилин\|хв | секунда\|секунди\|секунд\|сек\|с | на\|о\|близько | до |
| cs | hodina\|hodiny\|hodin\|h | minuta\|minuty\|minut\|min | sekunda\|sekundy\|sekund\|s | v\|na\|kolem | do |
| sk | hodina\|hodiny\|hodín\|h | minúta\|minúty\|minút\|min | sekunda\|sekundy\|sekúnd\|s | v\|na\|okolo | do |
| ro | oră\|ore\|h | minut\|minute\|min | secundă\|secunde\|sec\|s | la\|în\|pe la | până la |
| hu | óra\|ó | perc\|p | másodperc\|mp | -nál\|-nél\|kb | -ig |
| tr | saat\|sa | dakika\|dk | saniye\|sn | 'de\|'da\|civarı | -e kadar\|ile |
| sv | timme\|timmar\|tim\|h | minut\|minuter\|min | sekund\|sekunder\|sek\|s | vid\|på | till |
| no | time\|timer\|t | minutt\|minutter\|min | sekund\|sekunder\|sek\|s | ved\|på | til |
| da | time\|timer\|t | minut\|minutter\|min | sekund\|sekunder\|sek\|s | ved\|på | til |
| fi | tunti\|tuntia\|t | minuutti\|minuuttia\|min | sekunti\|sekuntia\|s | kohdassa | - |
| el | ώρα\|ώρες | λεπτό\|λεπτά\|λ | δευτερόλεπτο\|δευτερόλεπτα\|δευτ | στο\|στα | έως\|μέχρι |
| ar | ساعة\|ساعات | دقيقة\|دقائق\|د | ثانية\|ثوان\|ث | عند\|في | إلى\|حتى |
| he | שעה\|שעות | דקה\|דקות | שנייה\|שניות | ב- | עד |
| hi | घंटा\|घंटे | मिनट | सेकंड | पर | से\|तक |
| ja | 時間\|時 | 分 | 秒 | で\|に | から\|〜\|～ |
| ko | 시간\|시 | 분 | 초 | 에 | 부터\|까지\|~ |
| zh | 小时\|小時\|时\|時 | 分钟\|分鐘\|分 | 秒 | 在 | 到\|至\|~ |
| id | jam | menit\|mnt | detik\|dtk | di\|pada\|menit ke- | sampai\|hingga |

CJK forms `1分23秒`, `1時間2分`, `1분 23초` are supported with no spaces required. Languages `auto` = all tables. Test corpus: `tests/fixtures/feedback/<lang>.txt` with an expected JSON for **every** language.

## §13. Scanner (pre-export QA)

### 13.1 Checks (`src/core/scanner/checks/*.ts`, pure over `SequenceSnapshot` with `nests:'deep'`)
| Check id | Detects | Algorithm | Severity | Fix action |
|---|---|---|---|---|
| `black-gap` | Frames where **no enabled video clip** exists on any track (within range; ignores the last frame after the sequence end) | union of enabled video intervals → complement within `[range]`; ≥ 1 frame | error | "Close gap" (ripple delete gap on all tracks if no audio would be cut, else just jump) |
| `bleed-through` | Short gaps (≤ N frames, default 3) on an **upper** track during which a lower track shows | for each track k > 0: gaps between consecutive clips on k of length ≤ N where a clip on any track < k covers the gap, and clips on k exist within 2 s on both sides | warning | "Jump", "Extend previous clip" (`clip.setProps` end if media handles allow) |
| `warp-unanalyzed` | Warp Stabilizer present (matchName `AE.ADBE SubspaceStabilizer`, probe; display-name fallback) on clips, **including inside nests** | component scan. With the helper: optional *frame check* — export a frame at clip mid via `exportFramePng` and run `analyze-image bannerDetect` (detects the large centred banner overlay by colour/edge signature; reports confidence) | warning (error if the banner is detected) | "Jump" |
| `morphcut-unanalyzed` | Morph Cut transitions (QE transition names / `AE.ADBE MorphCut`, probe) | transition scan + same optional frame check at the transition centre | warning | "Jump" |
| `offline` | Clips whose project item is offline | `ClipSnapshot.offline` | error | "Reveal in project" |
| `duplicate-footage` | Same media (by path, or content hash via TX_ExtendScriptLib/helper when paths differ) used more than once with **overlapping source ranges** in different timeline places | group video clips by media; pairwise source-range overlap ≥ 1 s | info | "Jump to each" |
| `duplicate-music` | Same audio file used ≥ 2 times on audio tracks (music detected by duration ≥ 30 s or folder name containing "music") | group by media | info | "Jump" |
| `disabled-clips` | Disabled clips inside the range | flag | info | "Enable" |
| `unrendered-mogrt-fonts` | MOGRT clips whose font param references a font not installed (helper `/v1/fonts`) | compare | warning | — |

### 13.2 UI
Range (Whole / In–Out), check toggles, a **Scan** button, results grouped by check with counts and severity colours. Each row shows timecode, track and clip name, with actions. Nested results show a breadcrumb `Main ▸ Nest A ▸ V2`. Clicking a nested result opens that sequence and jumps to the inner time (`sequence.open` + `playhead.set`). "Export report" writes Markdown or JSON. Re-scan keeps the dismissed items dismissed (`dismissed: Set<findingKey>` per sequence).

## GROUP 3 — ANIMATOR

## §14. Tracker

### 14.1 Modes
* **Track Motion (point):** track a point or ROI and pin a target layer (text, MOGRT, image) to it.
* **Stabilize:** track features in the ROI and apply the inverse similarity transform to the clip itself.
* **3D Tracker (planar / 4-corner):** track a planar quad (homography) and corner-pin a target clip onto it (screen replacement).

### 14.2 Flow
1. Select the **source clip** (video) in the timeline, then press "Load frame". Texther grabs the source-media frame at the playhead through helper `media/frame`, mapping timeline → source time with the clip's in point and speed. If the codec is unsupported, it falls back to `sequence.exportFramePng` with the source track soloed, after a confirmation.
2. Draw on the frame canvas: point + search box (point mode), ROI (stabilize), or 4 draggable corners (planar). Zoom and pan the canvas, with a magnifier loupe while dragging.
3. Range: clip duration / In–Out / from playhead ±N s. Direction: forward / backward / both.
4. **Track** → `helper.track(…)` with progress, an overlay preview of the path drawn as it streams (partial results via `job.progress` stage `frame N`), and Cancel.
5. Review: a scrubber over the tracked range shows the overlay and per-frame confidence (red where it is < 0.5). Tools: smooth (Gaussian window 1–15 frames), trim the bad tail, manual keyframe correction (drag the point on any frame; the correction is interpolated to neighbours within ±K frames).
6. **Apply:**
   * Track Motion: pick a **target clip** (the selected clip on an upper track, or "Create text"). For each frame, `targetPos = mediaToSequence(trackPoint) + offset`, where the offset is chosen at the reference frame so the target keeps its current position. Writes `Motion.Position` keys (or `Transform.Position` if "Use Transform (motion blur)" is on). Optional rotation/scale follow (from the similarity solve on the feature cluster).
   * Stabilize: writes `Motion.Position/Rotation/Scale` keys on the source clip = inverse of the smoothed camera motion relative to the reference frame. Auto-zoom = the minimum scale that keeps the frame covered, computed from the max excursion (capped by the "Max zoom" slider, default 115%).
   * 3D Tracker: adds the **Corner Pin** effect (matchName table) to the target clip and writes `Upper Left/Upper Right/Lower Left/Lower Right` keys = the tracked quad mapped into the *target clip's* layer pixel space (`src/core/tracker/cornerpin.ts`, accounting for target media size, its Motion transform, and sequence size).
7. **Saved Tracks:** "Save track" → `tracks/<id>.json` `{ id, name, mode, mediaPath, srcRange, fps, frameSize, result: TrackResult, createdAt }`. A list with thumbnails can re-apply a track to a different target or the same source at another timeline position (the source time match is verified).

### 14.3 Coordinate mapping (`src/core/tracker/mapping.ts`)
`mediaToSequence(p: [nx, ny], media: {w, h}, motion: MotionState, seq: {w, h}) → [sx, sy]` (sequence-normalised), where `MotionState = { position: [x, y] /*normalised*/, scale: number /*%*/, scaleW?: number, uniform: boolean, rotation: number /*deg*/, anchor: [x, y] /*normalised in media*/ }`. The pixel-space formula is `S = Pos + R(rot) · diag(scale) · (P_media − Anchor)`. When the source clip's Motion is keyframed, it is evaluated per frame (linear interpolation of read keys).

### 14.4 Edge cases
Track lost (`ok:false`) → stop at `lostAtFrame` and offer "Re-anchor from here". Speed-ramped or time-remapped source → unsupported (notice). Interlaced/anamorphic media uses `pixelAspect` from the snapshot.

## §15. Ease Keyframes (+ unified Animator window)

### 15.1 Animator window
`com.texther.premiere.animator` (modeless, 420×560, resizable) **and** the panel tab `animator` render the same component with 4 tabs **Ease · Ramp · Anchor · Transfer**. There is one shared **undo history (20 steps)** across the 4 tabs, shown as a dropdown list "Undo: Ease 'Expo Out' on 3 params".

### 15.2 Ease UI
* Target: "Keyframes on selected clips". Texther reads all time-varying params of the selected clips (`clip.components withValues`) and lists them as `Clip ▸ Component ▸ Param (n keys)` with checkboxes, defaulting to all. The optional filter "only segments overlapping In–Out" restricts the key segments. Segments are consecutive key pairs `(k_i, k_{i+1})`.
* **Graph editor** (`src/panel/components/curve-editor.ts`): a 280×200 canvas with a cubic-Bézier curve from (0,0) to (1,1). Two draggable handles; `y` may go outside [−0.5, 1.5] for overshoot. Toggle **Value / Speed** graph (speed = derivative, drawn from the sampled curve). Numeric inputs `x1 y1 x2 y2` (3 decimals). Copy/paste as `cubic-bezier(…)`. A live preview dot animates along a track using the curve.
* **Preset library:** built-in (`src/core/animation/curves.ts`): linear, ease, ease-in, ease-out, ease-in-out (CSS), AE Easy Ease `(0.333,0,0.667,1)`, Easy Ease In `(0.333,0,1,1)`, Easy Ease Out `(0,0,0.667,1)`, quad/cubic/quart/quint/sine/expo/circ × in/out/inOut (Penner/easings.net Bézier approximations), back-in/out/inOut (overshoot), plus **user curves** (save, rename, delete, favourite; `presets/curves/<id>.json` `{id, name, bezier: [x1,y1,x2,y2], createdAt}`).
* **Apply mode:** **Bake** (default: exact curve, intermediate keys) or **Native** (sets Premiere interp `bezier` on both keys — Premiere's default handles; no custom shape). Bake density: every frame (default) / every 2 frames / adaptive (tolerance 0.5% of value delta).

### 15.3 Baking algorithm (`src/core/animation/bake.ts`)
Given segment `(t0, v0) → (t1, v1)` and Bézier `B`: for each frame time `t` in `(t0, t1)`, `u = (t − t0)/(t1 − t0)`. Solve `Bx(s) = u` for `s` with Newton-Raphson (8 iterations) and a bisection fallback to 1e-6. Then `y = By(s)` and `v = v0 + (v1 − v0)·y` (component-wise for points; colours not supported). In adaptive mode, start from the endpoints and recursively insert midpoints where linear interpolation error > tolerance (max 1 key per frame). All inserted keys use the `linear` interp, and the endpoints are set to `linear`. **Re-easing** removes previously baked inner keys first: the meta store `cacheDir/ease-meta/<clipNodeId>.json` records `{paramKey, t0, t1, bakedTicks[]}`. If the meta is missing, the user can choose "Remove all keys strictly between selected endpoint keys". Hard limit: 2,000 keys per param per operation (warn above).

### 15.4 Undo (`src/core/undo/history.ts`)
`UndoHistory<UndoEntry>`, capacity 20, persisted only in memory (it survives tab switches, not reloads). An entry stores `param.read` snapshots (all keys and static values) of every param before the change. Undo writes them back (`param.clearKeys` + `param.write`). Redo re-applies the stored op list. Each entry records the sequence ID. Undo is refused with a notice if the clip no longer resolves.

## §16. Speed Ramping (probe `timeRemap`)

### 16.1 Presets (`src/core/ramp/presets.ts`; durations in timeline seconds, speeds in %)
| Preset | Profile around anchor `a` |
|---|---|
| `hit` | `[a−0.50, a−0.12]` 100→300 ramp, `[a−0.12, a]` 300, `[a, a+0.60]` 25, `[a+0.60, a+0.80]` 25→100 |
| `slow-mo` | `[a, a+0.15]` 100→30, hold 30 until `a+1.0`, `[a+1.0, a+1.15]` 30→100 |
| `speed-up` | `[a, a+0.2]` 100→250, hold 250 until range end, `[end−0.2, end]` 250→100 |
| `slow-down` | `[a, a+0.4]` 100→40, hold 40 until the range end |
| `burst` | `[a−0.15, a]` 100→500, `[a, a+0.15]` 500→100 |

Every preset has an intensity (0.5–2×, scales speed deviations from 100%) and a duration scale (0.5–3×). The user can save custom presets as a list of `{ t: number (sec rel. anchor), speed: number }` points with ramp curve id.

### 16.2 Placement
* **At playhead:** anchor = playhead on the selected clip, or the topmost video clip under the playhead.
* **In–Out:** anchor = In, range end = Out (presets with "until range end" use the Out point).
* **At cut:** anchor = the edit point nearest the playhead. The pre-anchor part is applied to the outgoing clip and the post-anchor part to the incoming clip.

### 16.3 Computation (`src/core/ramp/compute.ts`)
`speedProfileToRemapKeys(profile, clip, frameRate, sourceDurationSec): { keys: TimeRemapKey[]; sourceConsumedSec: number; warnings: string[] }`. Ramps are baked into speed keys every 2 frames over ramp intervals, using the curve from the Ease presets (default easeInOut cubic). The speed integrates to source consumption. If it exceeds the available media, the profile is scaled down and a warning is raised. **Timeline duration is preserved:** the clip's end is not moved and audio is untouched, because Premiere time remapping affects video only. **Nest-safe:** remapping is applied to the nest TrackItem itself, never inside the nest.

### 16.4 Fallback
If `caps.timeRemap === 'none'`, the tab shows "Time Remapping isn't scriptable in this Premiere build" plus a link to the diagnostics probe. If it is `'readonly'`, the tab shows the current speed graph read-only.

## §17. Anchor Control

### 17.1 UI
A 3×3 grid of anchor buttons (TL…BR) and a drag pad (a scaled preview of the clip bounds with a draggable anchor crosshair, snapping to the 9 points and to thirds when Shift is held). Numeric X%/Y% fields (0–100% of the reference box). **Reference box:** Media bounds (default) / **Visible content** (alpha bounds) / Layer (graphic layers). Apply to: selected clips, or selected **Shape/Group/Text layers inside graphic clips** (each graphic layer component has its own Transform-like params; Texther lists those layer components for selection).

### 17.2 Math (`src/core/anchor/compensate.ts`)
Pixel space: `P' = P + R(θ) · S · (A' − A)`, where `S = diag(scaleW, scaleH)/100`. Values convert from and to normalised (`Motion.Position` is normalised to the sequence frame, `Motion.Anchor Point` is normalised to media, per the probe; the conversion table is in `src/core/premiere/param-space.ts`). If Position or Anchor are keyframed: for every key time of either param, compute the compensated position (evaluating the other param at that time) and write keys at the union of key times. The visual result must match within 0.5 px (unit-tested property: transform(corner) before == after).

**Visible content:** helper `analyze-image alphaBounds` on the source media (still images/PNG/PSD-as-flattened via helper decode, or a frame of video with alpha) → bounding box in media px. For graphic clips the layer bounds come from the layer's own params (approximation, labelled).

## §18. Motion to Transform

### 18.1 Behaviour
For each selected clip (video, image, graphic, nest):
1. Read `Motion` (matchName `AE.ADBE Motion`) or, for graphic layers, `Vector Motion`. Read static values and keys of Position, Scale, Scale Width, Uniform Scale, Rotation, Anchor Point, Anti-flicker.
2. `effect.add` **Transform** (`AE.ADBE Geometry2`; probe; display-name fallback per locale).
3. Map params (`src/core/transfer/map.ts`): Position → Position; Anchor → Anchor Point; Scale (+ Scale Width when non-uniform) → Scale Height/Width with Uniform Scale on or off; Rotation → Rotation; Opacity stays in the Opacity component. Keys are copied with their interpolation types. Point-space conversion follows the probe results (`param-space.ts`).
4. Set Transform `Use Composition's Shutter Angle = false` and `Shutter Angle = <setting, default 180>`.
5. Reset Motion: clear keys, Position = centre, Scale = 100, Rotation = 0, Anchor = media centre.
6. Record a Texther undo entry (snapshots of Motion + the created component index).

Options: shutter angle (0–360), "Only clips with Motion keyframes" (default on), "Keep Motion values (don't reset)" (off).

### 18.2 Edge cases
A clip that already has a Transform effect → "Add another / Merge into existing / Skip". Rotation keys with hold interp → copied as hold. Motion with keys on Anchor only → still migrated. A nested sequence → migrated on the nest item.

---

## Appendix A — Error & notice copy (excerpt; full list in `src/panel/i18n/en.json`)
| Key | Text |
|---|---|
| `notice.noSequence` | Open a sequence to use this tool. |
| `notice.helperStopped` | Texther Helper isn't running. [Start helper] |
| `notice.modelMissing` | The {model} model isn't installed yet (≈{size}). [Download] [Import file…] |
| `notice.capUnsupported` | Your Premiere Pro build doesn't expose {feature} to scripts. [Details] |
| `toast.cancelled` | Cancelled. Nothing was changed. / Cancelled after {n} of {total} steps. [Undo] |
