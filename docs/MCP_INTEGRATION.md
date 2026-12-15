# Texther — MCP Integration (Claude Code & other MCP clients)

> Normative. Texther exposes a local **Model Context Protocol (MCP)** server so an AI agent such as Claude Code can read the active Premiere sequence and **create, edit, restyle, translate and render captions from a prompt**, plus a curated set of other Texther actions. Wire contracts extend [`ARCHITECTURE.md`](ARCHITECTURE.md) §4. The caption data model (Caption Sets) is specified in [`FEATURES.md`](FEATURES.md) §2.9.

---

## 1. Goals & non-goals

**Goals**
* `claude mcp add texther -- "<path>/TextherHelper" mcp` is all a user needs. Claude Code then sees Texther tools.
* Prompts like *„Dodaj polskie napisy do aktywnej sekwencji w stylu Karaoke”*, *„Popraw literówki w napisach i zamień ‘premiera’ na ‘Premiere’”*, or *„Przetłumacz napisy na angielski jako nowy zestaw i wyrenderuj go na osobnej ścieżce”* work end to end.
* Humans and agents edit **the same caption model** (Caption Sets) with revisions, so every AI change is visible, undoable and editable in the Texther UI.
* Texther itself stays local-only. The MCP server talks only to 127.0.0.1 and never opens any network connection.

**Non-goals (v1)**
* No remote/HTTP MCP endpoint reachable from other machines.
* No arbitrary ExtendScript execution through MCP.
* No autonomous export/render of the final video.

---

## 2. Topology

```
Claude Code (MCP client)
   │  stdio, JSON-RPC 2.0 (newline-delimited)
   ▼
TextherHelper mcp            ← short-lived relay process spawned by Claude Code
   │  HTTP + WS on 127.0.0.1, token from <dataDir>/run/session.json
   ▼
TextherHelper serve (daemon) ── WS event `mcp.request` ──▶ background CEP extension
                                                            (src/background/mcp/*)
   ◀── POST /v1/mcp/response / /v1/mcp/progress ──────────  │
                                                            ▼ HostApi (JSX) + HelperApi + stores
                                                     Premiere Pro DOM, transcripts, caption sets
```

* **All tool logic lives in TypeScript** (`src/core/mcp/**` for schemas, validation and pure planning; `src/background/mcp/**` for handlers). It reuses the same core modules, `HostApi`, `runCommand` and stores as the UI. The C++ relay is a thin protocol adapter with no business logic.
* The relay starts and answers `initialize` even when Premiere is closed. `tools/list` is then served from the static manifest `<extRoot>/mcp/tools.json` (generated at build time from the TS definitions by `scripts/gen-mcp-manifest.mjs`). `tools/call` returns a tool error: *"Premiere Pro with Texther is not running. Open Premiere Pro (the Texther panel or background extension starts automatically)."*
* Premiere-side execution happens in the **background extension** (always running while Premiere runs), so the Texther panel does not need to be open. If an approval dialog is needed, the background extension opens the panel via `requestOpenExtension`.

---

## 3. Protocol details

### 3.1 MCP version & transport
* JSON-RPC 2.0 over **stdio**. One JSON message per line (UTF-8, no embedded newlines). Logs go to stderr only.
* Supported `protocolVersion` values: the latest MCP revision available when this is implemented (at least **`2025-06-18`**), plus `2025-03-26` for older clients. Negotiation: echo the client's version if supported, else answer with Texther's latest. The list lives in `native/helper/src/mcp/versions.hpp` and `src/core/mcp/versions.ts` (tests check they match).
* Server capabilities: `{ tools: { listChanged: true }, resources: { listChanged: true }, prompts: { listChanged: false }, logging: {} }`.
* `serverInfo = { name: "texther", title: "Texther for Premiere Pro", version: <TX version> }`.
* `instructions` (sent in the initialize result, English, < 1,500 chars): describes Caption Sets, the revision/`expectedRevision` rule, that times are seconds on the sequence timeline, and to call `texther_status` first and reply in the user's language (`uiLanguage`).
* Supported methods: `initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`, `resources/list`, `resources/read`, `resources/templates/list`, `prompts/list`, `prompts/get`, `logging/setLevel`, `notifications/cancelled` (→ cancel the call/job), and outgoing `notifications/progress` (when the request carried `_meta.progressToken`), `notifications/tools/list_changed` (registry changed, e.g. Premiere opened) and `notifications/message` (logging).
* Tool results carry both `content: [{ type: 'text', text: <compact JSON> }]` and `structuredContent` (matching `outputSchema`). Tool-level failures return `isError: true` with `structuredContent.error = { code, message, hint? }`. JSON-RPC errors are used only for protocol failures (`-32602` invalid params, `-32601` unknown method). Tool error codes (`src/core/mcp/errors.ts`, exhaustive): `NOT_ENABLED, NOT_APPROVED, PERMISSION_DENIED, USER_DECLINED, TEXTHER_NOT_RUNNING, NO_PROJECT, NO_SEQUENCE, NO_TRANSCRIPT, NOT_FOUND, REVISION_CONFLICT, INVALID_OP, PATH_NOT_ALLOWED, CAPABILITY_UNSUPPORTED, HELPER_REQUIRED, MODEL_MISSING, BUSY, CANCELLED, INTERNAL`. Each error carries an English `message` and an actionable `hint`.

### 3.2 Relay ⇄ daemon (protocol 1 additions — also listed in ARCHITECTURE §4.4)
| Method & path | Caller | Body | Response |
|---|---|---|---|
| `PUT /v1/mcp/registry` | background | `McpRegistry` (tools, resources, prompts, registryVersion) | `{}` (daemon emits WS `mcp.registryChanged` to relays) |
| `GET /v1/mcp/registry` | relay | – | `McpRegistry` / `404` if none registered (relay falls back to the static manifest) |
| `POST /v1/mcp/call` | relay | `{ callId, client: { name, version }, tool, arguments, waitTimeoutSec }` | holds the request open until the background responds → `{ result }` / `{ error }`; times out at `waitTimeoutSec + 5` with `BUSY` |
| `POST /v1/mcp/response` | background | `{ callId, result? , error? }` | `{}` |
| `POST /v1/mcp/progress` | background | `{ callId, progress, total?, message? }` | `{}` (→ WS `mcp.progress` to the relay owning `callId`) |
| `POST /v1/mcp/cancel` | relay | `{ callId }` | `{}` (→ WS `mcp.cancel` to background) |
| `GET /v1/mcp/resource?uri=…` | relay | – | `{ contents: [...] }` (proxied to background as a `resources/read` call) |

New WS event types (append to `HelperEvent`):
```ts
| { type: 'mcp.request'; callId: string; client: McpClientInfo; tool: string; arguments: unknown }   // daemon → background
| { type: 'mcp.cancel'; callId: string }                                                            // daemon → background
| { type: 'mcp.progress'; callId: string; progress: number; total?: number; message?: string }      // daemon → relay
| { type: 'mcp.registryChanged'; registryVersion: number }                                          // daemon → relays
```
If no background extension has registered within 10 s of a call, the daemon answers `UNSUPPORTED` with message "Texther is not connected to Premiere Pro".

### 3.3 Long-running calls
Tools that can take long (`transcribe`, `create_captions` with `source.kind = 'transcribe'`, `cut_silence`, `censor` scan) accept `wait: boolean` (default `true`) and `waitTimeoutSec` (default 110, max 600).
* While waiting, the handler emits progress, and the relay forwards it as `notifications/progress` if the client sent a progress token.
* If the timeout elapses, the result is `{ status: 'running', jobId }` and the agent polls `get_job`. Jobs keep running after a timeout.
* `notifications/cancelled` cancels the underlying Texther job, using the same path as the Busy Indicator's Cancel.

---

## 4. Security, consent & privacy

1. **Off by default.** Settings ▸ AI & MCP ▸ "Allow MCP clients (e.g. Claude Code)". While it is off, every call returns `NOT_ENABLED` with a hint telling the user to enable it in Texther.
2. **Client approval (pairing):** the first call from a new `clientInfo.name` (e.g. `claude-code`) shows a modal in the panel: *"Claude Code wants to read and edit your Premiere sequence through Texther. Text such as transcripts and captions that it reads will be sent by Claude Code to its AI provider."* Buttons: **Allow** / **Allow once** / **Deny**. The call waits up to 60 s, then returns `NOT_APPROVED`. Approved clients are stored in `mcp-clients.json` and can be revoked in Settings.
3. **Permission levels** (`settings.mcp.permission`):
   * `read` — status, sequences, transcripts, caption sets, markers, commands, jobs.
   * `edit` (default) — read + caption sets, markers, notes, playhead, animations, non-destructive commands, transcription, and Cut Silence *on a copy*.
   * `full` — edit + destructive operations (delete caption sets from the timeline, Cut Silence in place, Censor apply, destructive commands). Each destructive call still asks in the panel unless `settings.mcp.confirmDestructive` is off.
4. **Frames:** `get_frame` (sends a picture of the user's video to the agent) needs the separate toggle `settings.mcp.allowFrames` (default off).
5. **No escape hatches:** no tool executes arbitrary ExtendScript, shell commands, file reads outside Texther's own data, or keystrokes. `export_captions.path` must be inside the project folder, `Texther Media`, or a folder the user picked in the export dialog. Other paths → `PATH_NOT_ALLOWED`.
6. **Auditability:** every MCP call is appended to the **AI activity log** (`mcp-activity.json`, last 500 entries: time, client, tool, argument summary (no full transcript text), outcome, linked undo entry). It is visible in Settings ▸ AI & MCP ▸ Activity, and each mutating entry has an **Undo** button (Texther undo, ARCHITECTURE §7.5).
7. **Relay hardening:** the relay connects only to `127.0.0.1:<port>` from `session.json`, validates the token file's owner-only permissions, and refuses to run as a different OS user than the file owner.
8. **Busy & visibility:** MCP-initiated jobs show in the Busy Indicator with the label prefix "Claude Code ·" (the client title), so the user always sees what the agent is doing and can cancel it.

---

## 5. Tool catalogue (v1)

Conventions:
* Times are **seconds on the sequence timeline** (float, ms precision).
* `sequenceId` is optional everywhere and defaults to the active sequence.
* IDs are opaque strings. Lists are paginated with `offset`/`limit` (default 200, max 1,000) and return `total`.
* Every tool definition sets MCP `annotations` (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint: false`).

| # | Tool | Permission | Purpose |
|---|---|---|---|
| 1 | `texther_status` | read | Texther and helper versions, Premiere version, project name, active sequence summary, capabilities, models installed, `uiLanguage`, MCP permission level |
| 2 | `list_sequences` | read | id, name, duration, fps, frame size, isActive |
| 3 | `get_sequence` | read | tracks (index, name, kind, muted, locked, clip count), markers count, in/out, playhead, duration, fps, size; optional `includeClips` (paginated clip list with names, times, media type) |
| 4 | `get_transcript` | read | cached transcript for the sequence/range. `detail: 'text' \| 'segments' \| 'words'`, paginated. Error `NO_TRANSCRIPT` with hint "call transcribe" |
| 5 | `list_caption_sets` | read | id, name, language, target, segment count, revision, rendered state |
| 6 | `get_caption_set` | read | Caption Set with segments (paginated), optional `includeWords` |
| 7 | `list_markers` | read | markers (time, duration, name, comment, colour) |
| 8 | `list_commands` | read | registry search (`query`, `category`) → command ids and titles (for `run_command`) |
| 9 | `get_job` | read | job status / result |
| 10 | `get_frame` | read + `allowFrames` | PNG of the program frame at `timeSec`/playhead, `maxWidth` ≤ 1024 (default 768), returned as MCP `image` content |
| 11 | `transcribe` | edit | run Transcribe (FEATURES §2) and return a transcript summary (`transcriptId`, language, word count, duration) |
| 12 | `create_captions` | edit | create a Caption Set from transcribe / transcript / explicit segments / SRT / an existing set (duplicate, e.g. for translation), optionally render it |
| 13 | `edit_captions` | edit | apply a batch of `CaptionOp`s (§6) with optimistic concurrency, then re-render the changes |
| 14 | `style_captions` | edit | change render target and/or style preset/settings |
| 15 | `render_captions` | edit | (re)render a set to the timeline (diff-based) |
| 16 | `export_captions` | edit | write `srt \| vtt \| json \| txt` (allowed paths only); optionally return the content inline (≤ 200 KB) |
| 17 | `add_markers` | edit | create markers (and optionally linked Notes) |
| 18 | `add_notes` | edit | add notes to a notebook (marker sync per FEATURES §12) |
| 19 | `set_playhead` | edit | move the playhead |
| 20 | `apply_animation` | edit | apply a Manual Animation or profile to selected clips or given clip node ids |
| 21 | `run_command` | edit / full | run a registry command (`destructive` commands need `full`) |
| 22 | `cut_silence` | analyze: read · apply on copy: edit · in place: full | `mode: 'analyze' \| 'apply'` with FEATURES §8 parameters |
| 23 | `censor` | scan: read · apply: full | `mode: 'scan' \| 'apply'` with FEATURES §9 parameters |
| 24 | `delete_caption_set` | full | delete a set, optionally removing its clips or tracks from the timeline |

### 5.1 Key schemas (`src/core/mcp/schemas.ts`; JSON Schema draft 2020-12 subset, validated by `src/core/mcp/validate.ts`)
```ts
// create_captions input
{
  sequenceId?: string;
  name?: string;                                   // default "<Language> captions"
  language?: string;                               // ISO-639-1, e.g. "pl"; default: transcript language
  source:
    | { kind: 'transcribe'; language?: string /*'auto'|'pl'|…*/; model?: 'fast' | 'precise'; range?: RangeArg; tracks?: number[] }
    | { kind: 'transcript'; transcriptId?: string }          // latest for the sequence if omitted
    | { kind: 'segments'; segments: { start: number; end: number; text: string; speaker?: string }[] }   // e.g. agent-written translation
    | { kind: 'srt'; path: string }
    | { kind: 'captionSet'; captionSetId: string; keepTiming: true };  // duplicate (then edit_captions with translated text)
  format?: { maxCharsPerLine?: number; maxLines?: 1 | 2; maxWordsPerCaption?: number; minDurationSec?: number; maxDurationSec?: number; cutAware?: boolean };
  target?: 'auto' | 'caption-track' | 'mogrt' | 'raster';      // auto → §6.3
  style?: { preset?: string /* animated style id or reels style id */; settings?: Record<string, unknown> };
  render?: boolean;                                // default true
  wait?: boolean; waitTimeoutSec?: number;
}
type RangeArg = 'sequence' | 'inout' | { startSec: number; endSec: number };

// create/edit/style/render result (structuredContent)
{ captionSetId: string; revision: number; segmentCount: number; language: string; target: string;
  rendered: { done: boolean; clipsCreated: number; clipsUpdated: number; clipsRemoved: number; trackIndex?: number; warnings: string[] };
  changedSegmentIds?: string[] }

// edit_captions input
{ captionSetId: string; expectedRevision?: number; ops: CaptionOp[]; render?: boolean /*default true*/ }
```
On a revision mismatch, `edit_captions` returns `isError` with code `REVISION_CONFLICT`, the current revision and the list of segments changed since `expectedRevision`. The agent re-reads and retries.

### 5.2 Resources & prompts
* **Resources** (read-only, `resources/list` + templates):
  * `texther://sequence/{sequenceId}/transcript` (text/plain, paragraphs with timestamps)
  * `texther://captionset/{captionSetId}` (application/json)
  * `texther://captionset/{captionSetId}.srt` (text/plain)
  * `texther://status` (application/json)
* **Prompts** (`prompts/list`; arguments in brackets):
  * `caption_sequence` [language, style] — "Create captions for the active sequence in {language} using style {style}; verify with get_caption_set; fix obvious recognition errors."
  * `proofread_captions` [captionSetId] — "Read the caption set, fix spelling, punctuation and casing without changing timing; apply with edit_captions using expectedRevision."
  * `translate_captions` [captionSetId, targetLanguage] — duplicate, translate each segment keeping timing, respect max chars per line, render on a separate track.
  * `shorten_captions` [captionSetId, maxChars] — condense long captions for vertical video.

  Prompt texts are English. They instruct the agent to answer the user in `uiLanguage`.

---

## 6. Caption operations & rendering

### 6.1 `CaptionOp` (pure, `src/core/captionset/ops.ts`; also used by the Texther Caption Editor UI)
```ts
export type CaptionOp =
  | { op: 'set_text'; segmentId: string; text: string }                       // "\n" = manual line break
  | { op: 'set_timing'; segmentId: string; start?: number; end?: number }
  | { op: 'insert'; start: number; end: number; text: string; afterSegmentId?: string }
  | { op: 'delete'; segmentId: string }
  | { op: 'split'; segmentId: string; atSec?: number; atWordIndex?: number; atCharIndex?: number }
  | { op: 'merge'; segmentIds: string[] }                                       // must be adjacent
  | { op: 'replace'; find: string; replace: string; regex?: boolean; caseSensitive?: boolean; wholeWord?: boolean; segmentIds?: string[] }
  | { op: 'shift'; deltaSec: number; fromSec?: number; toSec?: number }
  | { op: 'set_speaker'; segmentIds: string[]; speaker: string | null }
  | { op: 'set_style'; segmentIds: string[]; style: Partial<SegmentStyle> | null }   // per-segment override (highlight words, colour)
  | { op: 'reflow'; format: CaptionFormat; segmentIds?: string[] };             // re-wrap/re-split by rules (FEATURES §2.5)
export function applyOps(set: CaptionSet, ops: CaptionOp[], ctx: { frameRate: FrameRate; sequenceDurationSec: number }): Result<{ set: CaptionSet; changed: Set<string>; warnings: string[] }, CaptionOpError>;
```
Rules:
* Ops apply atomically: all succeed or none apply. Times are frame-snapped, and overlaps are resolved by trimming the earlier segment (with a warning) or rejected when `strictTiming` is set.
* `set_text` keeps word timings when the text differs only in case or punctuation. Otherwise word timings are re-distributed in proportion to character counts inside the segment.
* Revision increments by 1 per successful batch. History keeps the last 50 batches (for Undo and conflict reports).

### 6.2 Diff rendering (`src/core/captionset/render-plan.ts`)
`planRender(prevRender: RenderState | null, set: CaptionSet, target): RenderPlan` gives the minimal list of host operations:

| Target | Create | Update text/style | Retime | Delete |
|---|---|---|---|---|
| `mogrt` | `mogrt.import` + `setParams` | `mogrt.setParams` in place | `clip.setProps` start/end | `clip.remove` |
| `raster` | render PNG → import → `clip.place` | re-render that segment's PNG(s) → replace clip (same track/time) | `clip.setProps` | `clip.remove` |
| `caption-track` | write SRT → `captions.createTrackFromSrt` | **full re-render**: write a new SRT and create a new caption track. The previous Texther caption track is removed if `caps.captionsRemove` (probe), else the result warns *"Previous caption track V… remains — delete it in Premiere"* | same as update | same as update |

`RenderState { target, trackIndex, segmentClips: Record<segmentId, string /*nodeId*/[]>, srtPath?, renderedRevision }` is stored in the Caption Set. Clips created by Texther are named `TX Caption · <setName> · <n>` so they can be re-identified if `nodeId`s change (project reopened).

### 6.3 Target `auto`
`mogrt` if a compatible plain caption template exists (`assets/mogrt/captions/plain.mogrt`, contract FEATURES §3.4), else `raster`. `caption-track` is chosen only when explicitly requested. It is best for broadcast or accessibility deliverables, but it cannot be edited in place.

---

## 7. Configuration for clients

### 7.1 Claude Code
Settings ▸ AI & MCP shows ready-to-copy commands with the real helper path:
```bash
# Windows (per-user install)
claude mcp add --scope user texther -- "%APPDATA%\Adobe\CEP\extensions\com.texther.premiere\bin\win-x64\TextherHelper.exe" mcp
# macOS
claude mcp add --scope user texther -- "/Library/Application Support/Adobe/CEP/extensions/com.texther.premiere/bin/macos/TextherHelper.app/Contents/MacOS/TextherHelper" mcp
```
`.mcp.json` (project scope) equivalent:
```json
{ "mcpServers": { "texther": { "command": "<absolute path to TextherHelper>", "args": ["mcp"] } } }
```
The UI resolves `%APPDATA%` to the absolute path before copying. Other MCP clients that support stdio servers (Claude Desktop, IDE agents) use the same command.

### 7.2 Relay CLI
`TextherHelper mcp [--data-dir P] [--log-level warn] [--client-name-override X]`. Exit on stdin EOF. The relay never spawns the daemon. If the daemon is not running it still serves `initialize`/`tools/list` from the static manifest (§2).

---

## 8. Implementation map

| Part | Files |
|---|---|
| Tool definitions, schemas, validator, versions | `src/core/mcp/{tools,schemas,validate,versions,errors}.ts` |
| Caption Set model, ops, render planning, SRT/VTT import-export | `src/core/captionset/{model,ops,render-plan,io}.ts` |
| Handlers (background) | `src/background/mcp/{router,approval,activity-log,handlers/*.ts}` |
| Approval modal + Settings ▸ AI & MCP + Activity view | `src/panel/shell/mcp-approval.ts`, `src/panel/shell/settings/ai-mcp.ts` |
| Static manifest generator | `scripts/gen-mcp-manifest.mjs` → `dist/cep/mcp/tools.json` |
| Dev relay (Node, for local testing without native) | `scripts/texther-mcp-dev.mjs` — the same stdio protocol as the C++ relay, talking to `scripts/mock-helper-server.mjs` or a real daemon |
| C++ relay | `native/helper/src/mcp/{relay,jsonrpc,stdio,versions}.{hpp,cpp}`, CLI `mcp` sub-command |
| Daemon routes | `native/helper/src/api/routes_mcp.cpp` (+ the mock server equivalents) |
| Tests | `tests/unit/mcp/**`, `tests/unit/captionset/**`, `tests/flows/mcp-*.flow.test.ts`, `tests/protocol/mcp-relay.test.ts` (spawns the dev relay and later the native relay), `native/tests/test_mcp_jsonrpc.cpp` |

### 8.1 Local end-to-end without Premiere
1. `node scripts/mock-helper-server.mjs --port 47800 --dev-token` (writes a dev `session.json` into a temp data dir).
2. `npm run dev -- --helper=server`. The demo's background router connects to the mock server and registers the MCP registry.
3. `claude mcp add texther-dev -- node <repo>/scripts/texther-mcp-dev.mjs --data-dir <tempDataDir>`.
4. In Claude Code: *"Dodaj polskie napisy do aktywnej sekwencji"*. The demo's Mock Premiere inspector shows the caption clips appearing, and `edit_captions` updates them in place.

---

## 9. Acceptance criteria (summary; phase 19 in PLAN)
* Static manifest and live registry are identical (generated from one source). Every tool has an input schema, an output schema, annotations and a permission level.
* The validator rejects bad input with `-32602`-style details. Permission gating, the approval timeout and the destructive confirmation are each covered by tests.
* `applyOps` property tests: atomicity, no overlaps, frame snapping, revision increments, word-timing preservation for case-only edits.
* `planRender` produces minimal ops (an update of one segment touches exactly one clip for `mogrt` and `raster`).
* The protocol test drives the dev relay over stdio: initialize/version negotiation, tools/list (Premiere closed → static manifest), a tools/call round-trip, progress notifications, cancellation, `REVISION_CONFLICT`.
* The C++ relay passes the same protocol test (CI) and has unit tests for JSON-RPC framing (partial lines, UTF-8, 10 MB messages rejected).
* Flow: "create Polish captions → proofread via edit_captions → translate to English as a new set → export SRT" on the `podcast-2cam` mock scenario.
