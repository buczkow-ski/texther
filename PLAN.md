# Texther — Master Implementation Plan

**Texther** is a free, open-source (MIT), offline, telemetry-free all-in-one productivity plug-in for **Adobe Premiere Pro 2025+ (v25.0+)** on Windows and macOS. Extension bundle `com.texther.premiere`, URI scheme `texther://`, macro files `.txmacro`. Native components: `TextherHelper`, `TX_ControlSurface`, `TX_ExtendScriptLib`, `TextherImporter`.

This plan is the implementer's roadmap and the reviewer's audit checklist. The detailed specifications are:

| Doc | Scope |
|---|---|
| [`docs/FEATURES.md`](docs/FEATURES.md) | What every tool does: flows, controls, data schemas (`.txmacro`, transcript JSON …), shortcuts, edge cases |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Processes, CEP⇄JSX protocol + `HostApi`, helper IPC protocol + `HelperApi`, storage layout, Mock Bridge, capability probe |
| [`docs/NATIVE_STACK.md`](docs/NATIVE_STACK.md) | C++20 helper and libraries, whisper.cpp/ggml/VAD, audio, tracker, platform adapters, Premiere SDK targets, models, licences |
| [`docs/UI_DESIGN.md`](docs/UI_DESIGN.md) | Tokens, components, Split View visuals, Busy Indicator, preview patterns |
| [`docs/BUILD_AND_INSTALL.md`](docs/BUILD_AND_INSTALL.md) | Toolchains, scripts, CEP manifest, CMake presets, installers, CI |
| [`docs/MCP_INTEGRATION.md`](docs/MCP_INTEGRATION.md) | Local MCP server: Claude Code and other agents create, edit, translate and render captions from a prompt; consent, permissions, tool catalogue, relay |
| [`docs/LOCALIZATION.md`](docs/LOCALIZATION.md) | Polish (release-blocking) + English UI, Polish caption typography, Polish data tables, formatting, tests |

**Normative precedence when docs disagree:** ARCHITECTURE (contracts) > MCP_INTEGRATION (MCP contracts) > FEATURES (behaviour) > LOCALIZATION > NATIVE_STACK > UI_DESIGN > BUILD_AND_INSTALL > this plan's summaries.

**Product-level requirements added by the product owner (2026-12-02):** (a) **Polish must definitely work.** It is release-blocking across the UI, transcription, caption typography, Notes, Censor and formatting (LOCALIZATION). (b) **An MCP connection between Texther and AI agents such as Claude Code**, so captions can be created, added and edited in videos from a prompt (MCP_INTEGRATION). Both are folded into phases 3/4/6/10 and the new phases 19–20. Report any conflict you find in the PR description instead of silently picking a side.

---

## 1. Ground rules for the implementer

1. **Locally verifiable first.** The dev machine has Node, npm, Python 3.12, clang (no STL headers) and git, but no MSVC, CMake or Premiere. Phases 0–11 (all TypeScript and JSX) must be **100% green locally** with `npm run lint && npm run typecheck && npm test && npm run build`. The native phases (12–17) must pass `npm run check:native` locally (zig-based compile check, NATIVE_STACK §12) and are authoritative on CI runners.
2. **Spec traceability.** Every module's top-of-file comment cites its spec section, e.g. `// spec: FEATURES §8.2, ARCHITECTURE §3.4`. Every test file's `describe` names the spec section it covers.
3. **No silent scope changes.** Anything not buildable as specified (for example, a DOM capability that turns out not to exist) is implemented behind the capability flag with the documented fallback and listed in `docs/DOM_PROBE_RESULTS.md` (created in phase 2, filled in phase 18).
4. **Dependencies:** npm runtime dependencies are limited to `@tanstack/virtual-core`, `jszip` and `pako`. Native dependencies are limited to whisper.cpp/ggml and miniaudio. Anything else needs a plan amendment.
5. **Style:**
   * TypeScript: `strict`, no `any` (ESLint `@typescript-eslint/no-explicit-any: error`), no default exports, named factories, and `Result<T, E>` (`src/core/util/result.ts`) for expected failures. Exceptions are only for programmer errors.
   * Files are kebab-case, types PascalCase, functions camelCase.
   * C++: `.clang-format` (LLVM base, 120 columns), namespaces `tx::<lib>`.
6. **Privacy invariants (never break):**
   * No network code outside `native/libs/tx_stt/model_download.cpp`, `native/libs/tx_net/http_client*`, `scripts/models.py`, `scripts/fetch-profanity-lists.py` and CI.
   * No analytics, crash upload or update pings.
   * Logs exclude content (transcripts, names, paths) by default.
7. **Commits:** one logical change per commit, conventional prefix (`feat(cut-silence): …`), tests in the same commit.

---

## 2. Repository layout (target end state)

```
texther/
├─ PLAN.md  README.md  LICENSE  THIRD_PARTY_LICENSES.md  CHANGELOG.md  CONTRIBUTING.md
├─ .editorconfig .gitattributes .gitignore .prettierrc.json .clang-format .clang-tidy
├─ package.json  package-lock.json  tsconfig.json  tsconfig.node.json  vite.config.ts  vitest.config.ts  eslint.config.js
├─ assets/
│  ├─ icon.svg                         brand mark (existing)
│  ├─ library/catalog.json  library/…  Animations Library catalogue + packs (FEATURES §5)
│  ├─ mogrt/{captions,reels,text}/     designer-authored templates (contract FEATURES §3.4)
│  ├─ profanity/<lang>.txt × 46        (FEATURES §9.3)
│  └─ previews/                        webm/png previews
├─ cep/
│  ├─ CSXS/manifest.xml.tmpl           (BUILD §3.1)
│  ├─ .debug                           (BUILD §3.2)
│  ├─ lib/CSInterface.js               vendored, unmodified
│  └─ icons/                           generated by scripts/gen-icons.mjs
├─ src/
│  ├─ core/                            PURE TS — no DOM/CEP/Node
│  │  ├─ util/ (result, ids, events, log, prng, deep-equal, debounce, hash-sha1)
│  │  ├─ time/ (ticks, framerate, timecode)
│  │  ├─ model/ (ids, shared types)
│  │  ├─ settings/ (schema, defaults, validate, migrations)
│  │  ├─ layout/ (split)
│  │  ├─ input/ (accelerator)
│  │  ├─ undo/ (history)
│  │  ├─ premiere/ (effect-names, volume, param-space, interp)
│  │  ├─ transcript/ (schema, validate, segment, srt, replace, case, rules/{generic,pl,cs,sk,cjk,th}, data/whisper-languages)
│  │  ├─ captionset/ (model, ops, render-plan, io)        Caption Sets — shared by UI + MCP
│  │  ├─ mcp/ (tools, schemas, validate, versions, errors)  MCP tool definitions (single source)
│  │  ├─ captions/ (reels-layout, keywords, interpolate-words, data/{fillers,stopwords,reels-styles})
│  │  ├─ animation/ (recipe, compile, bake, bezier, curves, catalog/{moves,effects,loops,letters,outline-glow}, random, profiles)
│  │  ├─ library/ (catalog, user-index, mogrt-inspect, prproj)
│  │  ├─ search/ (registry, rank, fuzzy, sources/*, data/premiere-commands)
│  │  ├─ macros/ (schema, validate, run)
│  │  ├─ deeplink/ (parse, build, routes)
│  │  ├─ silence/ (envelope, plan)
│  │  ├─ censor/ (normalize, match, plan, data/languages)
│  │  ├─ audio/ (wav)
│  │  ├─ paste/ (track-alloc, fit)
│  │  ├─ timer/ (model, tracker, reports, currencies, csv)
│  │  ├─ notes/ (model, extract, sync, data/time-words)
│  │  ├─ scanner/ (intervals, checks/*, report)
│  │  ├─ tracker/ (mapping, smoothing, stabilize, cornerpin, saved)
│  │  ├─ zoom/ (box-math, infinity, sfx-pick)
│  │  ├─ ramp/ (presets, compute)
│  │  ├─ anchor/ (compensate)
│  │  └─ transfer/ (map)
│  ├─ bridge/
│  │  ├─ index.ts  host-api.ts  host-types.ts  host-protocol.ts  helper-api.ts  helper-types.ts  errors.ts  batch.ts  bus-events.ts
│  │  ├─ cep/ (cep-host, helper-client, helper-launcher, event-bus, cep-env, dialogs)
│  │  ├─ node/ (paths, node-fs, helper-client-node, mini-ws)
│  │  ├─ storage/ (node-file-store, local-storage-store, memory-store, settings-store)
│  │  └─ mock/ (ppro-dom/*, jsx-vm-host, mock-helper, mock-bus, scenarios/*.json)
│  ├─ panel/
│  │  ├─ index.html  main.ts  app.ts
│  │  ├─ shell/ (tab-bar, split-view, pane, drag-drop, busy-indicator, toasts, settings-modal, theme, keyboard)
│  │  ├─ components/ (UI_DESIGN §6 list)
│  │  ├─ icons/icons.ts
│  │  ├─ i18n/en.json  i18n/pl.json  i18n/index.ts (ICU subset, Intl.PluralRules)
│  │  ├─ styles/ (tokens.css, base.css, components.css, shell.css)
│  │  └─ modules/
│  │     ├─ types.ts  registry.ts
│  │     ├─ text-animate/{reels,animated,manual}/   transcribe/   library/{animations,user}/
│  │     ├─ search/   cut-silence/   censor/   paste/   timer/   notes/   scanner/
│  │     ├─ tracker/   zoom/   animator/{ease,ramp,anchor,transfer}/
│  ├─ searchbar/ (index.html, main.ts)      animator/ (index.html, main.ts)
│  ├─ background/ (index.html, main.ts, helper-lifecycle.ts, router.ts, timer-service.ts, mcp/{router,approval,activity-log,handlers/*})
│  └─ demo/ (index.html, main.ts, inspector/*)
├─ jsx/  vendor/json2.js  src/*.jsx (ARCHITECTURE §3.5)
├─ native/ (NATIVE_STACK §2)
├─ models/manifest.json  models/.gitkeep
├─ scripts/ build-jsx.mjs check-es3.mjs check-css-tokens.mjs check-boundaries.mjs assemble-cep.mjs package-cep.mjs
│           dev-link-cep.mjs player-debug-mode.mjs gen-icons.mjs gen-third-party.mjs third-party-static.json sync-version.mjs
│           mock-helper-server.mjs models.py fetch-profanity-lists.py check-native.py native-local.py
│           gen-mcp-manifest.mjs texther-mcp-dev.mjs check-i18n.mjs
│           zig-cc.cmd zig-cxx.cmd mac-universal.sh mac-build-pkg.sh tests/ (python unittest)
├─ installer/ windows/texther.iss  macos/{distribution.xml,scripts/{preinstall,postinstall},Uninstall Texther.command}
├─ tests/
│  ├─ unit/**            mirrors src/core/**
│  ├─ bridge/**          host/helper adapters, storage, batch
│  ├─ jsx/**             real JSX bundle in Node vm against ppro-dom mock
│  ├─ panel/**           components + shell (happy-dom)
│  ├─ flows/**           headless end-to-end tool flows on mock bridge
│  ├─ protocol/**        HelperClient ⇄ mock-helper-server (HTTP+WS+auth)
│  ├─ arch/**            import boundaries, no-network grep, no `new Function` in dist
│  └─ fixtures/**        accelerators.json, transcripts/, feedback/<lang>.txt(+.json), mogrt/ (generated), audio-envelopes/, scanner/
├─ docs/ FEATURES.md ARCHITECTURE.md NATIVE_STACK.md UI_DESIGN.md BUILD_AND_INSTALL.md MCP_INTEGRATION.md LOCALIZATION.md DOM_PROBE_RESULTS.md
└─ .github/workflows/ ci.yml native.yml release.yml
```

---

## 3. Phases

Each phase lists its **deliverable files**, its **spec references** and its **acceptance criteria (AC)**. A phase is done only when all of its ACs pass and the review checklist items tagged with that phase are ticked. Phases 0–11 are sequential (each builds on the previous). Phases 12–16 (native) may proceed in parallel with phases 4–11 after phase 2 freezes the wire contracts.

**Execution order:** 0 → 11, then **19** (MCP, TS side; locally verifiable), then 12 → 17 and **20** (native MCP relay, after 12), then 18 (real-Premiere validation, last). Phase numbers are stable IDs used by the checklist, not a strict sequence.

### Phase 0 — Scaffolding & tooling
**Files:** `package.json` (scripts per BUILD §2.1), `tsconfig*.json`, `vite.config.ts`, `vitest.config.ts`, `eslint.config.js`, `.prettierrc.json`, `.editorconfig`, `.gitattributes` (LF everywhere except `*.bat *.cmd` CRLF; `*.png *.webm *.mogrt binary`), `.gitignore` (`node_modules dist coverage .venv-native native/.deps native/build* sdk/ models/*.bin *.part`), `LICENSE` (MIT, "Texther contributors"), `README.md` (rewrite: what/why, install, dev quick start, privacy statement, links to docs), `CONTRIBUTING.md`, `CHANGELOG.md`, `scripts/check-boundaries.mjs`, `scripts/check-css-tokens.mjs`, stub `src/panel/index.html` + `main.ts` rendering "Texther", `tests/arch/boundaries.test.ts`, `tests/arch/no-network.test.ts`.
**AC:**
- `npm ci && npm run lint && npm run typecheck && npm test && npm run build` succeed on a clean clone.
- `tests/arch/no-network.test.ts` fails if `src/**` contains `fetch(`, `XMLHttpRequest`, `WebSocket(`, `http.request` or `https` outside `src/bridge/cep/helper-client.ts`, `src/bridge/node/*` and `src/bridge/mock/*`.
- The boundary checker rejects a deliberately bad import (a test fixture proves it).

### Phase 1 — Core foundations
**Files:** `src/core/util/*`, `src/core/time/*`, `src/core/model/ids.ts`, `src/core/settings/*`, `src/core/layout/split.ts`, `src/core/input/accelerator.ts`, `src/core/undo/history.ts`, `src/core/premiere/{volume,param-space,interp,effect-names}.ts`, `tests/fixtures/accelerators.json`, `tests/unit/{time,settings,layout,input,undo,premiere}/**`.
**Spec:** ARCHITECTURE §3.2, §4.6, §7.1; FEATURES §P.2, §0.6, §15.4.
**AC:**
- Ticks ⇄ seconds ⇄ timecode round-trips for 23.976, 24, 25, 29.97 DF/NDF, 30, 50, 59.94, 60 fps (property tests over 10k random values).
- `split.ts`: every transition in FEATURES §P.2 is covered. `canDrop` and `dropTab` agree. `validateLayout` never throws on fuzzed input (1,000 random JSON blobs).
- `accelerator.ts` parses every valid and rejects every invalid case in `accelerators.json` (≥ 60 cases, including mac/win aliasing).
- Settings defaults validate. The migration framework runs `v0 → v1` on a fixture.
- Core coverage ≥ 90% lines.

### Phase 2 — Bridge contracts, JSX framework, mocks
**Files:** `src/bridge/{index,host-api,host-types,host-protocol,helper-api,helper-types,errors,batch,bus-events}.ts`, `src/bridge/cep/*`, `src/bridge/node/*`, `src/bridge/storage/*`, `src/bridge/mock/ppro-dom/*`, `src/bridge/mock/{jsx-vm-host,mock-helper,mock-bus}.ts`, `src/bridge/mock/scenarios/{empty,podcast-2cam,reels-vertical,qa-problems,keyframes}.json`, `jsx/vendor/json2.js`, `jsx/src/{00_prelude…03_caps,10_project…21_native,90_probe,99_dispatch}.jsx` (all handlers in ARCHITECTURE §3.4), `scripts/{build-jsx,check-es3,mock-helper-server}.mjs`, `docs/DOM_PROBE_RESULTS.md` (template with a table per capability: expected / observed / Premiere build / date), `tests/jsx/**`, `tests/bridge/**`, `tests/protocol/**`.
**Spec:** ARCHITECTURE §3, §4, §6, §8, §9.
**AC:**
- `npm run build:jsx` produces `dist/cep/jsx/texther.jsx`. `check-es3` passes on the bundle **and** rejects fixtures containing `let`, `=>`, a trailing comma, a getter and `.forEach` without a polyfill.
- **Every `HostApi` method** has a JSX handler and at least one `tests/jsx` test that runs the real bundle in `vm` against the ppro-dom mock (success + one failure path). A contract test enumerates `HostApi` keys (from a const list exported next to the interface) against `TX.handlers` and fails on a mismatch.
- `JsxVmHost` passes the same test suite in Node and in a happy-dom "browser" (`new Function` path).
- `mock-helper-server` implements every endpoint in ARCHITECTURE §4.4. Protocol tests cover: 401 without a token, 421 for a bad Host header, 403 for a foreign Origin, WS subprotocol auth, job progress → done, cancel within 500 ms, `GET result` 409 before done, LRU expiry.
- `NodeFileStore` atomic write survives a simulated crash (a temp file is left behind; the next read uses the original). `update()` re-applies on a concurrent mtime change.
- `runBatched` honours `AbortSignal` between chunks and reports partial counts.

### Phase 3 — Panel shell & design system
**Files:** `src/panel/styles/*`, `src/panel/components/*` (all of UI_DESIGN §6), `src/panel/icons/icons.ts`, `src/panel/shell/*`, `src/panel/i18n/*`, `src/panel/modules/{types,registry}.ts` with placeholder modules for all 13 tabs, `src/searchbar/*`, `src/animator/*`, `src/background/*` (skeletons), `src/demo/**` (inspector: timeline canvas, effect controls list, scenario picker, helper and focus simulators), `scripts/gen-icons.mjs`, `cep/CSXS/manifest.xml.tmpl`, `cep/.debug`, `scripts/assemble-cep.mjs`, `scripts/dev-link-cep.mjs`, `scripts/player-debug-mode.mjs`, `tests/panel/**`.
**Spec:** FEATURES §P; UI_DESIGN §2–§6, §9; BUILD §2.3–§3.
**AC:**
- `npm run dev` shows the panel with 13 tabs, a scrollable tab bar, and Split View drag & drop into all 8 layouts with persistence across reloads (LocalStorageStore). Busy Indicator in Off/Banner/Glow is demonstrable via a demo "Fake job" button. Toasts and the Settings modal (all sections present; unimplemented ones show "Coming in phase N") work.
- Component tests (happy-dom) for every component: render, update, events, `aria-*`, keyboard. The Split View drag simulation test covers centre, edge and invalid drops and `Esc` cancel.
- `check-css-tokens` passes (no hex literals outside `tokens.css`).
- `dist/cep` contains the manifest with the version injected, the 4 HTML entries, the icons, the jsx bundle and CSInterface.
- **i18n:** `src/panel/i18n/{en,pl}.json` complete for every string introduced so far. `check-i18n` passes (key and placeholder parity, valid ICU). Polish plural tests pass (LOCALIZATION §5). The language switch (Auto/English/Polski) re-renders without reload. The pseudo-locale overflow test passes for the shell and all components at 300 px. *Every later phase must keep `pl.json` complete; a missing key fails `lint`.*

### Phase 4 — Transcribe (TS side)
**Files:** `src/core/transcript/*` (incl. `rules/{generic,pl,cs,sk,cjk,th}.ts`), `src/core/captionset/{model,io}.ts`, `src/panel/modules/transcribe/*`, `tests/unit/transcript/**`, `tests/flows/transcribe.flow.test.ts`, `tests/fixtures/transcripts/*.json` (incl. `pl-vlog.json`).
**Spec:** FEATURES §2 (incl. §2.9 model), LOCALIZATION §3; ARCHITECTURE §4.5 (`TranscribeRequest`).
**AC:**
- **Polish:** the sierotki, abbreviation and number+unit rules pass `rules-pl.test.ts`. The `pl-vlog` fixture produces a byte-exact SRT golden (diacritics, BOM, CRLF). With the UI in Polish and language `auto`, the Transcribe tool pre-selects `pl`. Replace rules use `\p{L}` boundaries (`replace-pl.test.ts`).
- Transcribe saves a Caption Set (`target: 'caption-track'`, render state recorded). The `io.ts` SRT/VTT/JSON import-export round-trips.
- Segmentation obeys all 5 split rules, including cut-awareness. Golden tests for EN, a CJK sample (zh) and Thai, plus property tests (no overlaps, frame-snapped, `minDuration` honoured unless the next caption starts sooner).
- SRT writer output is byte-exact against golden files (BOM + CRLF). The JSON validator rejects 10 malformed fixtures.
- Replace-words: word/phrase/regex/case rules, plus CSV import/export round-trip.
- Flow test: mock scenario `podcast-2cam` → transcribe → JSON file written to the mock FS, SRT imported, caption track created in the mock sequence; cancel mid-job leaves no files.
- The UI renders model-missing / helper-stopped / capability-missing notices correctly (tests).

### Phase 5 — Animation engine, Manual Animations, curves & baking
**Files:** `src/core/animation/**` (90 recipes), `src/core/undo/*` (if not done), `src/panel/components/curve-editor.ts`, `src/panel/modules/text-animate/manual/*` (incl. `preview-css.ts`), `tests/unit/animation/**`.
**Spec:** FEATURES §4, §15.2–§15.3.
**AC:**
- Catalogue = exactly 90 recipes (24/20/16/16/14) with unique ids. Every recipe compiles for a reference clip in In and Out, and loops fill the clip. Snapshot tests of the `ParamWriteOp[]` output.
- Bezier solver: |x(s) − u| < 1e-6 across 10k random curves. Bake output is monotonic in time and exact at the endpoints. Adaptive mode respects the tolerance (sampled check).
- Random mode is reproducible from its seed. Profiles save, load and apply.
- Flow test: apply `move.pop` In + `effects.fade` Out to 3 clips in the `keyframes` scenario → expected keys in the mock DOM. "Clear Texther animations" removes exactly those.

### Phase 6 — Reels Captions & Animated Captions
**Files:** `src/core/captions/**`, `src/core/captionset/{ops,render-plan}.ts`, `src/core/library/mogrt-inspect.ts`, `src/panel/modules/text-animate/{reels,animated}/*` (incl. `raster-renderer.ts`), `src/panel/modules/transcribe/caption-editor/*` (Caption Editor, FEATURES §2.9), `tests/fixtures/mogrt/make-mogrt.mjs`, `tests/unit/{captions,captionset}/**`, `tests/flows/{reels,animated-captions,caption-editor}.flow.test.ts`.
**Spec:** FEATURES §1, §2.9, §3; MCP_INTEGRATION §6; LOCALIZATION §3.2–§3.3.
**AC:**
- `applyOps` property tests (MCP_INTEGRATION §9): atomic, no overlaps, frame-snapped, revision +1 per batch, word timings kept on case-only edits. `planRender` is minimal (one segment edit = one clip touched for `mogrt` and `raster`; full re-render for `caption-track` with the `captionsRemove` fallback warning).
- Caption Editor flow: edit text, split, merge, shift, find/replace and render on the mock. Undo/redo via revision history. External-change conflict banner.
- Reels and Animated Captions persist Caption Sets (`raster` / `mogrt` targets). Polish card building respects sierotki. The glyph coverage check warns for a font lacking Polish diacritics (canvas stub test).
- `buildCards` golden tests (punctuation, pauses, char limits, balanced wrapping, hold/min durations, frame snapping). `cardStates` gives one state per visible word.
- The raster renderer draws a deterministic image for a fixed state in happy-dom with a canvas stub. Its pure layout part (text measurement injected) is unit-tested for line positions and highlight boxes. PNG dedupe by hash works.
- The MOGRT contract validator accepts a compliant fixture and rejects one missing `TX Active Word` with a clear reason.
- Flow tests: the 5-step wizard on `reels-vertical` → PNGs in the mock FS, clips placed back-to-back on the lowest free track, embeds placed above, In animation applied to first states only. Animated Captions with a fixture template → one MOGRT per page with hold keys.

### Phase 7 — Animations Library & User Library
**Files:** `src/core/library/{catalog,user-index,prproj}.ts`, `assets/library/catalog.json` (schema-valid, empty items), `tools/library-add.mjs`, `src/panel/modules/library/{animations,user}/*`, `tests/unit/library/**`, `tests/fixtures/prproj/sample.prproj` (tiny generated gzip XML), `tests/flows/library.flow.test.ts`.
**Spec:** FEATURES §5, §6.
**AC:**
- The virtual grid renders 5,000 synthetic items with fewer than 80 DOM tiles at once (test).
- `prproj.ts` lists sequences from the fixture (streaming inflate).
- Insert rules (lowest free track, transition centred on the nearest edit) are verified on the mock.
- The Edit mode bulk update writes params to all checked MOGRT clips. Edit presets round-trip.
- User Library: add, move, rename, delete folders and items; the `ON TIMELINE` badge is computed from mock usage; missing-file state shows.

### Phase 8 — SearchBar, commands, shortcuts, deep links, macros
**Files:** `src/core/search/**`, `src/core/macros/**`, `src/core/deeplink/**`, `src/panel/modules/search/*` (palette settings, shortcut table + recorder, macro builder, deep links), `src/searchbar/*` (popup UI), `src/background/router.ts`, `tests/unit/{search,macros,deeplink}/**`, `tests/flows/{searchbar,macro}.flow.test.ts`.
**Spec:** FEATURES §7; ARCHITECTURE §7.4, §7.6.
**AC:**
- Ranking benchmark: < 8 ms per query over 5,000 entries (Vitest bench, CI threshold 15 ms to absorb runner noise). Fuzzy golden tests for prefix, word-start and diacritics.
- All commands in the built-in catalogue are registered, each with an `available()` check. `jsx`-tier commands execute on the mock.
- `.txmacro` validator: unknown fields are preserved, cycles rejected, depth ≤ 4, and import collisions handled. The runner reports per-step status and stops or continues per `onError`. Export → import round-trip is byte-identical modulo `updatedAt`.
- The deep-link parser covers every route in ARCHITECTURE §7.6, plus encoding edge cases and destructive-command confirmation gating.
- Simulated helper `hotkey` / `deeplink` events (mock) reach `runCommand` through the background router (flow test).

### Phase 9 — Cut Silence, Auto Censor, Paste Image
**Files:** `src/core/silence/*`, `src/core/censor/**`, `src/core/audio/wav.ts`, `src/core/paste/*`, `assets/profanity/*.txt` (46 files with headers), `scripts/fetch-profanity-lists.py`, `src/panel/components/waveform.ts`, `src/panel/modules/{cut-silence,censor,paste}/*`, `tests/unit/{silence,censor,paste,audio}/**`, `tests/flows/{cut-silence,censor,paste}.flow.test.ts`.
**Spec:** FEATURES §8, §9, §10.
**AC:**
- `planCuts` property tests: cuts never overlap speech after padding, are frame-snapped inward and merged, and respect `minCutMs`. Re-planning from a cached envelope runs in < 5 ms for 1 h of 10 ms hops.
- Flow: Cut Silence on `podcast-2cam` → a sequence copy is created and the expected ranges are removed on all unlocked tracks (ripple) in the mock. The locked-track dialog path works. Markers-only mode creates markers only.
- Censor matcher: normalisation, leetspeak, prefix/contains/phrase, allow-list (Scunthorpe test), CJK contains. There are 46 registry entries, each with a file and a source header (test).
- Censor apply: volume-dip keys (4 per hit, level mapping via `volume.ts`), beeps on a single consolidated track, and cut & disable fallback when `trackItemDisabled=false`.
- `wav.ts` output parses as valid RIFF with exact duration (sample count).
- Paste: track allocation never overlaps (property test over random timelines), a new track is added when needed, and fit scale is correct for 6 aspect cases.

### Phase 10 — Timer, Notes, Scanner
**Files:** `src/core/timer/**`, `src/background/timer-service.ts`, `src/core/notes/**`, `src/core/scanner/**`, `src/panel/components/mini-timeline.ts`, `src/panel/modules/{timer,notes,scanner}/*`, `tests/fixtures/feedback/<27 langs>.txt|.json`, `tests/fixtures/scanner/*.json`, `tests/unit/{timer,notes,scanner}/**`, `tests/flows/{timer,notes,scanner}.flow.test.ts`.
**Spec:** FEATURES §11, §12, §13.
**AC:**
- Timer state machine (fake clock): activation and deactivation, idle pause, other-Adobe-app attribution, merge gap, persistence cadence, crash-loss ≤ 30 s, year rollover to the archive. CSV/JSON reports are byte-exact against golden files. The currency list has 54 entries and formats via `Intl` for each.
- Notes extraction: every one of the 27 language fixtures matches its expected JSON (timestamps, ranges, text). The **Polish fixture has ≥ 25 lines** covering inflected units, ranges and „około” (LOCALIZATION §3.4). Timer: PLN formatting and the "Excel (Polish)" CSV golden pass. Censor Polish tests (`pl.test.ts`) are included in phase 9. Two-way marker sync diff handles create/update/delete/import/conflict.
- Scanner: every check id in FEATURES §13.1 detects its planted problem in `qa-problems` (including inside a nest) and reports **no** false positive on `podcast-2cam`. "Close gap" fix works on the mock.

### Phase 11 — Animator group (TS side)
**Files:** `src/core/{tracker,zoom,ramp,anchor,transfer}/**`, `src/panel/components/frame-canvas.ts`, `src/panel/modules/{tracker,zoom}/*`, `src/panel/modules/animator/{ease,ramp,anchor,transfer}/*`, `src/animator/main.ts`, `tests/unit/{tracker,zoom,ramp,anchor,transfer}/**`, `tests/flows/{tracker,zoom,ease,ramp,anchor,transfer}.flow.test.ts`.
**Spec:** FEATURES §14–§18.
**AC:**
- `mediaToSequence` is verified against hand-computed cases (scale, rotation, anchor offset, pixel aspect). Stabilize smoothing and correction keep the reference frame at identity. Corner-pin mapping matches projected corners within 0.01 px.
- Zoom box math: the box centre maps to the frame centre and the scale equals frameW/boxW. Infinity-zoom continuity: last-frame scale of clip A equals the inverse start scale of clip B within 1e-6. The SFX picker chooses by duration, direction and pan (table test).
- Ramp: each preset's speed integrates to the expected source consumption. Clamping when media runs short gives a warning. "At cut" splits correctly between two clips.
- Anchor: the transformed corners before and after are equal within 0.5 px for 1,000 random transforms, including keyframed Position/Anchor.
- Motion→Transform map: values and keys copied, Motion reset, undo restores the exact original params (mock).
- Animator window: shared 20-step undo across tabs (flow test), and capability-disabled Ramp when `timeRemap='none'`.

### Phase 12 — Native foundations (helper skeleton)
**Files:** `native/CMakeLists.txt`, `native/CMakePresets.json`, `native/cmake/*`, `native/libs/tx_base/**`, `native/libs/tx_net/**`, `native/libs/tx_platform/{include,win,mac}/{paths,process,security}*`, `native/helper/src/{main.cpp,cli/*,app/{daemon,scheduler,events},api/*}`, `native/helper/resources/**`, `native/tests/{tx_test.hpp,test_json.cpp,test_http.cpp,test_ws.cpp,test_crypto.cpp,test_accelerator.cpp}`, `native/check-includes.json`, `scripts/{check-native.py,native-local.py,zig-cc.cmd,zig-cxx.cmd}`.
**Spec:** NATIVE_STACK §1–§3, §7 (paths/process/security), §9, §10, §12; ARCHITECTURE §4.1–§4.4.
**AC:**
- `npm run check:native` passes locally (zig). The `win-msvc` and `mac-*` CI builds pass with `-Werror`/`/WX`.
- `TextherHelper serve` writes `session.json` (owner-only ACL / 0600) and prints `TEXTHER_READY`. `/v1/health`, `/v1/ping` and auth rules behave as the protocol tests specify. **The TS protocol test suite (`tests/protocol`) runs against the real helper** when `TEXTHER_HELPER_BIN` is set (CI job), using the same assertions as against the mock server.
- Single-instance and parent-PID exit work (CI test spawns and kills the parent).

### Phase 13 — Native audio, STT, VAD, silence, peaks
**Files:** `native/libs/tx_audio/**`, `native/libs/tx_stt/**`, `native/helper/src/app/jobs/{transcribe,silence,peaks,render_audio,model_download}.cpp`, `models/manifest.json`, `scripts/models.py`, `scripts/tests/test_models.py`, `native/tests/{test_silence,test_edl,test_words,test_stt_smoke}.cpp`.
**Spec:** NATIVE_STACK §4, §5, §11.
**AC:**
- `tx_test_silence` passes on synthetic signals (±10 ms). `tx_test_words` passes all token-stream cases. `tx_test_edl` checks offsets to ±1 sample.
- CI `stt-smoke` transcribes `jfk.wav` with the tiny model: expected phrase present, monotonic word times. Cancel during transcription ends in `cancelled` within 500 ms (CI test with a long looped input).
- GPU fallback: forcing an invalid GPU index retries on CPU and reports it.
- `models.py` unit tests (mocked HTTP) cover resume, hash mismatch and the record-hashes write.

### Phase 14 — Native vision & image analysis
**Files:** `native/libs/{tx_vision,tx_video,tx_image}/**`, `native/helper/src/app/jobs/{track,analyze_image}.cpp`, `native/tests/test_vision.cpp`.
**Spec:** NATIVE_STACK §6.
**AC:** `tx_test_vision` meets the accuracy targets (LK < 0.05 px, homography < 0.3 px under 30% outliers, synthetic sequence quad error < 1 px after 120 frames). `TextherHelper track --bench` prints fps meeting NATIVE_STACK §6.5 on CI runners (soft gate, logged). The PNG-sequence frame source works on all OSes.

### Phase 15 — Native platform integrations
**Files:** `native/libs/tx_platform/**` (hotkeys, keyboard_hook, clipboard, focus_watcher, ui_focus, keystroke, permissions, uri_scheme, fonts, http_client, png_codec), the matching helper routes.
**Spec:** NATIVE_STACK §7; FEATURES §7.4, §10.2–§10.3, §11.2.
**AC:** Compiles on both CI OSes. Unit-testable decision logic (smart-paste decision table, accelerator→VK/keycode maps, Adobe app identification table) is isolated in portable files and tested. A manual verification script `docs/DOM_PROBE_RESULTS.md#native` lists the steps for phase 18.

### Phase 16 — Premiere SDK targets (gated)
**Files:** `native/premiere/**`, `native/cmake/PremiereSdk.cmake`, `native/tests/test_synth.cpp`.
**Spec:** NATIVE_STACK §8.
**AC:**
- With the option OFF (default), configure ignores `premiere/` entirely.
- With the option ON and no SDK, configure fails with the exact guidance message.
- `TEXTHER_BUILD_ES_LIB_STANDALONE=ON` builds `TX_ExtendScriptLib` on both CI OSes.
- The SDK-independent cores (`synth_core`, `cs_core`) are unit-tested.
- With the SDK present (maintainer/secret CI), all three targets build and PiPL resources are embedded.

### Phase 17 — Packaging, installers, CI, compliance
**Files:** `.github/workflows/{ci,native,release}.yml`, `scripts/{package-cep,gen-third-party,sync-version,mac-universal.sh,mac-build-pkg.sh}`, `installer/**`, `THIRD_PARTY_LICENSES.md`, `scripts/third-party-static.json`.
**Spec:** BUILD §4.5–§8; NATIVE_STACK §13.
**AC:**
- `ci.yml` is green on 3 OSes and `native.yml` is green.
- A dry-run `release.yml` (`workflow_dispatch` with `dry_run: true`) produces unsigned `.zxp`, Inno web/full installers, a `.dmg` and `SHA256SUMS.txt`.
- `gen-third-party --check` passes. The installer scripts pass `iscc` compile in CI.

### Phase 19 — MCP integration (TypeScript side; locally verifiable)
**Files:** `src/core/mcp/{tools,schemas,validate,versions,errors}.ts`, `src/background/mcp/{router,approval,activity-log}.ts`, `src/background/mcp/handlers/*.ts` (one per tool in MCP_INTEGRATION §5), `src/panel/shell/mcp-approval.ts`, `src/panel/shell/settings/ai-mcp.ts`, `scripts/gen-mcp-manifest.mjs`, `scripts/texther-mcp-dev.mjs`, mock-helper-server `/v1/mcp/*` routes, `tests/unit/mcp/**`, `tests/flows/{mcp-captions,mcp-captions-pl,mcp-permissions}.flow.test.ts`, `tests/protocol/mcp-relay.test.ts`.
**Spec:** MCP_INTEGRATION (all); FEATURES §2.9, §P.3, §P.7; ARCHITECTURE §4.4–§4.5 MCP rows.
**AC:**
- All 24 tools are defined once in `tools.ts`, each with input/output schemas, annotations and a permission level. `dist/cep/mcp/tools.json` equals the live registry (test).
- Validator: every tool rejects malformed input with path-specific messages (table test).
- Gating: MCP disabled → `NOT_ENABLED`. Unknown client → approval modal, then Allow / Allow once / Deny / 60 s timeout paths. `read` level blocks edit tools. Destructive tools ask unless the setting is off. `get_frame` needs `allowFrames`. `export_captions` path allow-list.
- Long-call behaviour: `wait=false` returns a `jobId`. A timeout returns `{status:'running'}`. Progress events are forwarded. `notifications/cancelled` cancels the Texther job.
- **Dev relay protocol test** (stdio, spawned process): initialize + version negotiation, tools/list (with the mock server stopped → static manifest), tools/call round-trip, progress, cancel, `REVISION_CONFLICT`, `TEXTHER_NOT_RUNNING`.
- **Flow (Polish):** `create_captions {source:{kind:'transcribe', language:'pl'}}` on `podcast-2cam`, then `edit_captions` (fix 3 typos with `expectedRevision`), then `create_captions {source:{kind:'captionSet'}}` + `edit_captions` with translated text (English set on a separate track), then `export_captions srt`. The mock timeline reflects every step. The activity log has 4 entries with working Undo.
- Manual (documented in README): `npm run dev -- --helper=server` + `claude mcp add texther-dev -- node scripts/texther-mcp-dev.mjs …`. A Polish prompt in Claude Code creates captions visible in the demo inspector.

### Phase 20 — Native MCP relay & broker
**Files:** `native/helper/src/mcp/{relay,jsonrpc,stdio,versions}.{hpp,cpp}`, `native/helper/src/api/routes_mcp.cpp`, the CLI `mcp` sub-command, `native/tests/test_mcp.cpp`.
**Spec:** NATIVE_STACK §9.5; MCP_INTEGRATION §3.
**AC:** `tx_test_mcp` passes. **`tests/protocol/mcp-relay.test.ts` passes against the native relay + native daemon** in CI (`TEXTHER_HELPER_BIN`), with the same assertions as the dev relay. The relay serves the static manifest when the daemon is down, refuses a non-owner-only `session.json`, and exits cleanly on stdin EOF.

### Phase 18 — Real-Premiere validation & hardening (manual, maintainer with Premiere 25.x)
**Files:** `docs/DOM_PROBE_RESULTS.md` (filled), fixes, calibration constants (`bannerDetect`, volume mapping, interp constants, param spaces), `CHANGELOG.md`.
**AC:** Every capability in ARCHITECTURE §9 is recorded for Windows **and** macOS on Premiere 25.x (and the latest 26.x if available). Every risk in §6 is closed or mitigated with its fallback. The manual QA script (§4.6) passes on both OSes.

---

## 4. Verification & test plan

### 4.1 Test layers
| Layer | Tooling | Location | Runs |
|---|---|---|---|
| Unit (pure core) | Vitest | `tests/unit/**` | local + CI |
| Component / shell | Vitest + happy-dom | `tests/panel/**` | local + CI |
| JSX integration | Vitest + Node `vm` + ppro-dom mock running the **real bundle** | `tests/jsx/**` | local + CI |
| Bridge & storage | Vitest | `tests/bridge/**` | local + CI |
| Tool flows (headless E2E) | Vitest: controller + `JsxVmHost` + `MockHelper` + `MemoryStore`; assertions on the mock project state | `tests/flows/**` | local + CI |
| Helper protocol | Vitest + `mock-helper-server` (and the real helper on CI) | `tests/protocol/**` | local + CI |
| Architecture guards | Vitest | `tests/arch/**` | local + CI |
| Native unit | CTest + `tx_test.hpp` | `native/tests` | CI (+ local via zig, best effort) |
| Native compile check | `scripts/check-native.py` | — | local + CI |
| STT smoke | CTest label `models` + CLI | CI `stt-smoke` | CI |
| Python scripts | `unittest` | `scripts/tests` | local + CI |
| Manual Premiere QA | checklist §4.6 | — | phase 18 / each release |

### 4.2 Coverage thresholds (`vitest.config.ts`, enforced)
`src/core/**` ≥ 90% lines / 85% branches · `src/bridge/**` ≥ 80% lines · `src/panel/modules/**/{state,controller}.ts` ≥ 75% lines · global ≥ 80% lines. Native: no gate, but every `libs/*` has a test executable.

### 4.3 Determinism rules
No `Date.now()`/`Math.random()` in core: inject `Clock` and `Prng` (seeded `mulberry32`). Snapshot tests contain no absolute paths or timestamps. Mock-helper timing uses fake timers.

### 4.4 Fixtures
`tests/fixtures/` holds: `accelerators.json` (shared with C++), `transcripts/{en-podcast,zh-short,th-short,cuts}.json`, `feedback/<lang>.txt` + `.expected.json` × 27, `audio-envelopes/*.json`, `scanner/*.json`, a generated `mogrt/` (by `make-mogrt.mjs`), `prproj/sample.prproj` (generated by `tests/fixtures/make-prproj.mjs`), `macros/*.txmacro` (valid and invalid).

### 4.5 Commands the reviewer runs
```bash
npm ci && npm run lint && npm run typecheck && npm run test:coverage && npm run build && npm run build:demo
npm run test:protocol            # helper protocol + MCP dev-relay stdio tests
python -m unittest discover -s scripts/tests
python -m venv .venv-native && .venv-native/Scripts/pip install ziglang cmake ninja && npm run check:native
npm run dev     # manual demo walkthrough of all 19 tools (scenarios: podcast-2cam, reels-vertical, qa-problems, keyframes)
```

### 4.6 Manual Premiere QA script (phase 18 and every release; Windows + macOS)
1. Install the signed build → the panel appears without PlayerDebugMode, the background extension starts the helper, and Settings ▸ Diagnostics shows capabilities.
2. Split View: build `grid-4`, restart Premiere, and confirm the layout is restored.
3. Transcribe 2 min (Fast, GPU and CPU) → caption track plus JSON. Check cut-aware splitting on a multi-clip sequence.
4. Reels wizard end to end on a 9:16 sequence. Animated Captions with one template.
5. Apply 5 Manual Animations (In, Out, Loop, effect-based, ease-baked).
6. Library insert (MOGRT + transition). User Library `.prproj` sequence import.
7. SearchBar via `Ctrl+Space` / `Opt+Space`: apply a VST audio effect, a transition and a preset. Run a 4-step macro. Trigger a `texther://` link from the OS (Stream Deck "Website" action or the shell).
8. Cut Silence on a copy (all tracks stay in sync). Auto Censor in both methods with a beep on a single track.
9. Paste Image: Smart Ctrl+V (Windows; also confirm normal text paste in a title still works) and Ctrl+Cmd+V (macOS).
10. Timer across Premiere → After Effects → idle. Notes feedback paste with markers, edit a marker in Premiere, pull. Scanner on a planted-problem project, including a Warp Stabilizer inside a nest.
11. Tracker (point, stabilize, planar) on real footage, including a ProRes file on Windows (PNG fallback). Zoom with Auto SFX. Infinity Zoom.
12. Ease bake and re-ease. Speed ramp presets (if `timeRemap`). Anchor 9-point with rotation and scale. Motion→Transform with motion blur visible in render.
13. Pull the network cable or block the helper's outbound traffic → no feature except model download is affected (privacy check). Inspect the logs for content leakage.
14. **Polish:** switch the UI to Polski and walk through every tab (no English leftovers, no clipped labels). Transcribe a real ≥ 2-minute Polish recording with Fast and Precise and note the WER in `DOM_PROBE_RESULTS.md`. Check line breaks have no hanging single-letter words. Reels card with „zażółć gęślą jaźń” renders correctly. A Polish feedback wall produces correct markers. Censor catches inflected Polish profanity.
15. **MCP with Claude Code:** `claude mcp add` with the real helper. Enable MCP and approve the client. Ask in Polish: „Dodaj polskie napisy do aktywnej sekwencji w stylu Karaoke”, then „Popraw literówki”, then „Przetłumacz na angielski jako nowy zestaw”. Verify the timeline, the activity log, Undo from the log, and the destructive confirmation (`cut_silence` in place). Close Premiere and confirm `tools/list` still answers while calls return `TEXTHER_NOT_RUNNING`.

---

## 5. Implementation order inside each tool (template)
1. Pure core module + unit tests (red → green).
2. JSX handlers needed (if new) + `tests/jsx`.
3. Controller and state reducer + flow test on the mock.
4. View (DOM) + component tests for any new component.
5. Commands and deep links contributed to the registry.
6. Demo scenario updated so the tool can be exercised manually.
7. Spec cross-check against FEATURES, and a note in `DOM_PROBE_RESULTS.md` for any (probe) item touched.

---

## 6. Risk register
| ID | Risk | Likelihood | Mitigation / fallback (already specified) |
|---|---|---|---|
| R1 | Time Remapping not writable via ExtendScript | High | `caps.timeRemap`; Speed Ramping disabled with an explanation (FEATURES §16.4) |
| R2 | Caption text not readable via the DOM | Medium | `.srt` import path (FEATURES §3.2) |
| R3 | Custom Bézier handles not settable; interp constants differ | Certain / Medium | Bake to linear keys (FEATURES §15.3); constants verified by deep probe |
| R4 | QE DOM unavailable or changed in a future build | Medium | `caps.qe` fallbacks per ARCHITECTURE §9 |
| R5 | Control Surface SDK lacks command execution | Medium | `kys` keystroke tier, then "unsupported" (FEATURES §7.2) |
| R6 | ExternalObject ABI mismatch | Low | Pure-ES3 fallbacks; ABI verified in phase 18 |
| R7 | No native drag-to-timeline from CEP | High | Double-click/insert as primary (FEATURES §5.2) |
| R8 | Volume level mapping differs | Medium | Centralised in `volume.ts`, calibrated in phase 18 |
| R9 | MOGRT templates need a designer (AE/Premiere) | Certain | Raster backend for Reels; contract + validator; library ships empty-but-functional |
| R10 | Profanity lists missing for some of the 46 languages | High | Community starter lists + custom words; UI badge |
| R11 | Codec not decodable by MF/AVF (ProRes on Windows, BRAW, R3D) | High | PNG-sequence via `exportFramePng`; Premiere-render audio fallback |
| R12 | Low-level keyboard hook flagged by AV or interferes with text entry | Medium | Active only while Premiere is foreground; UIA text-field guard; user toggle; default **on** but one-click off |
| R13 | `Ctrl+Space` conflicts with IME on CJK Windows | Medium | Configurable; conflict hint in Settings |
| R14 | Vulkan driver issues | Medium | Automatic CPU fallback; Device setting |
| R15 | ExtendScript slow for thousands of keyframes | Medium | Chunked batches, adaptive bake density, 2,000-key warning |
| R16 | Modeless window chrome differs per OS | Low | Frame detection (BUILD §3.1) |
| R17 | macOS Accessibility permission lost on unsigned updates | Medium | Only needed for the keystroke tier; signed releases recommended |
| R18 | Adobe moves Premiere extensibility to UXP; CEP deprecation | Medium (long-term) | Pure core + `HostApi` abstraction let a future UXP shell reuse ~85% of the code; no CEP-specific logic in core |
| R19 | whisper.cpp API churn | Medium | Pinned tag; all whisper calls confined to `whisper_engine.cpp` / `word_assembler.cpp` |
| R20 | An AI agent makes unwanted timeline changes via MCP | Medium | Off by default, per-client approval, permission levels, destructive confirmation, activity log with Undo, Caption Sets revisioned, Cut Silence on copy by default |
| R21 | Transcript/caption text read via MCP leaves the machine through the AI client | Certain (by design, user opt-in) | Explicit consent text in the approval modal; Texther itself sends nothing; `get_frame` behind a separate toggle; README privacy section |
| R22 | Native caption tracks can't be edited in place via the DOM | High | Caption Sets as source of truth; `mogrt`/`raster` targets edited in place; `caption-track` full re-render with the `captionsRemove` probe/fallback warning |
| R23 | Polish recognition quality on noisy audio or proper names | Medium | Precise model recommendation, glossary prompt, Replace-words, Caption Editor and agent proofreading (`proofread_captions` prompt) |
| R24 | Chosen caption font lacks Polish glyphs | Medium | Glyph coverage check + presets with Polish-capable fonts; template manifest `glyphsVerified` |

---

## 7. Review checklist (used to audit the implementation)

Tag = the phase where the item becomes checkable. ☐ = to verify; record evidence (file:line or command output) in the review.

### 7.1 Architecture & boundaries
- ☐ [P0] `src/core` imports nothing from `bridge`/`panel` or Node/DOM globals (`check-boundaries` + `tests/arch`).
- ☐ [P2] Every `HostApi` method ⇄ JSX handler parity test exists and passes. Wire types match ARCHITECTURE §3.4 exactly (names, optionality).
- ☐ [P2] Every helper endpoint in ARCHITECTURE §4.4 is implemented in the mock server **and** the native router, with identical JSON shapes (`helper-types.ts` ⇄ `api/types.hpp` field-by-field review).
- ☐ [P3] Tools follow the module shape (`index/view/controller/state/css`). No tool reaches into another tool's internals (shared logic lives in core).
- ☐ [P8] All invocation paths (UI, SearchBar, hotkey, deep link, macro) go through `runCommand`.

### 7.2 ExtendScript
- ☐ [P2] `check-es3` is clean. No ES5+ syntax. Polyfills are guarded.
- ☐ [P2] `TX.dispatch` always returns a JSON envelope and never throws to CEP.
- ☐ [P2] Handlers that change mute/selection/playhead restore state in `finally`.
- ☐ [P2] Ticks are handled as strings with no float precision loss (test > 10 h timelines).
- ☐ [P2] QE usage is guarded by `caps.qe`.

### 7.3 Security & privacy
- ☐ [P2/P12] Helper binds 127.0.0.1 only. Token is 32 random bytes from the OS CSPRNG. Constant-time compare. Host/Origin checks. WS subprotocol auth. No token in URLs or logs.
- ☐ [P12] `session.json` is owner-only (verified: ACL dump on Windows CI, `stat` on macOS CI).
- ☐ [P0+] The no-network guard test passes. A native grep finds no sockets outside `tx_net`, and no HTTP client use outside `model_download.cpp`.
- ☐ [P13] Model downloads use pinned revisions with SHA-256 verification. The release blocks on empty hashes.
- ☐ [all] Logs contain no transcript text, clip names or paths unless verbose mode is on. Diagnostics export is user-initiated only.
- ☐ [P8] Destructive deep links require confirmation. Keystroke endpoint limits apply (grammar, rate limit, Adobe-foreground only).

### 7.4 Correctness & robustness
- ☐ [P4–P11] Every tool shows a precondition notice instead of failing (no sequence, no helper, model missing, capability missing).
- ☐ [P4–P11] Long jobs are cancellable. Cancel leaves no partial artefacts (files deleted or listed for undo).
- ☐ [P9] Destructive tools default to a copy or a Texther undo entry. Locked tracks are never modified.
- ☐ [P4–P11] Frame snapping is applied to all video edits. No overlaps are created (property tests).
- ☐ [P2] Atomic JSON writes with `.bak`. Stores re-read on `settings.changed`.
- ☐ [P13] The STT word timeline is monotonic. VAD offsets map to the original timeline (fixture with leading silence).

### 7.5 UI / UX / a11y
- ☐ [P3] Tokens only (lint). Amber used for primary, focus and selection only. Dark host theme sync works (demo toggle).
- ☐ [P3] Split View matches FEATURES §P.2 (8 layouts, invalid zones, persistence, min sizes, keyboard).
- ☐ [P3] Busy Indicator Off/Banner/Glow states match UI_DESIGN §5, including reduced motion.
- ☐ [P3+] All controls are keyboard reachable with a visible focus ring. Icon buttons have labels. Text goes through i18n.
- ☐ [P3+] Every tool usable at 300 px width and adapts at ≥ 720 px (UI_DESIGN §8).

### 7.6 Performance
- ☐ [P8] SearchBar < 8 ms per query at 5k entries.
- ☐ [P7] Virtual grid/list keeps DOM nodes bounded.
- ☐ [P9] Silence re-plan < 5 ms per hour of audio.
- ☐ [P5] Bake ≤ 2,000 keys per param per op, with a warning. JSX writes are chunked (≤ 200 ops per evalScript).
- ☐ [P14] Tracker fps targets logged.

### 7.7 Native code quality
- ☐ [P12] C++20 only, no forbidden dependencies (CMake `FetchContent` list = whisper.cpp + miniaudio).
- ☐ [P12] `-Werror`/`/WX` clean on CI. No exceptions cross C ABIs. `Result<T>` at library boundaries.
- ☐ [P12–P15] Platform code is isolated in `win/`/`mac/`. Portable decision logic is unit-tested.
- ☐ [P13] whisper usage is confined to `whisper_engine.cpp`/`word_assembler.cpp`. DTW/flash-attn exclusivity is respected. GPU→CPU fallback works.
- ☐ [P16] SDK headers are included only via `tx_sdk_shim.h`. The SDK is not committed. Configure behaves as specified with the option ON/OFF.

### 7.8 Packaging, CI, licensing
- ☐ [P3] `dist/cep` layout matches BUILD §2.4. The manifest has 4 extensions, host `PPRO [25.0,99.9]` and CSXS 12.
- ☐ [P17] CI matrices per BUILD §7. Actions pinned by SHA. Least-privilege permissions.
- ☐ [P17] Installers: per-user default, Premiere-running check, protocol registration, a clean uninstall that asks about user data. The DMG contains a pkg + uninstaller.
- ☐ [P17] `THIRD_PARTY_LICENSES.md` is complete (NATIVE_STACK §13), generated and checked in CI. The LDNOOBW attribution is present in list headers.
- ☐ [P0] No competitor names, logos or assets anywhere in the repo or UI. All brand strings are "Texther".

### 7.9 MCP integration
- ☐ [P19] One source of tool definitions (`src/core/mcp/tools.ts`). The static manifest equals the live registry. Every tool has a schema, output schema, annotations and a permission level.
- ☐ [P19] No tool can run arbitrary ExtendScript, shell commands, keystrokes or file reads outside the allow-list. All mutations go through the same core code paths as the UI (`applyOps`, `runCommand`, tool controllers).
- ☐ [P19] Off by default. Approval modal, permission levels, destructive confirmation and `allowFrames` gating are implemented and tested. The activity log holds no transcript content and offers Undo.
- ☐ [P19] Caption Set revisions and `expectedRevision` conflicts work. Agent edits show the badge and refresh an open Caption Editor.
- ☐ [P19/P20] Relay: stdout carries JSON-RPC only, version negotiation, progress, cancellation, static-manifest fallback, the owner-only token check, and connections to 127.0.0.1 only. Native and dev relays pass the same protocol test.

### 7.10 Polish & localization
- ☐ [P3+] `pl.json` is complete (lint-enforced). Polish plurals are correct. No hard-coded UI strings. The pseudo-locale shows no clipping at 300 px.
- ☐ [P4/P6] Polish caption typography rules (sierotki, abbreviations, number+unit) in both caption segmentation and Reels cards. Locale-aware casing. `\p{L}` replace boundaries.
- ☐ [P13] UTF-8 split-token assembly is correct for Polish diacritics (native test).
- ☐ [P9/P10] Polish Censor (inflection prefixes, no `ł→l` folding), Polish Notes fixture, PLN/CSV formatting.
- ☐ [P18] Manual Polish QA (step 14) passed and WER recorded.

### 7.11 Documentation
- ☐ [P0] README covers install, dev quick start, privacy statement and doc links.
- ☐ [P18] `DOM_PROBE_RESULTS.md` is filled for Windows + macOS. The spec docs are updated wherever reality diverged (with a changelog note).
