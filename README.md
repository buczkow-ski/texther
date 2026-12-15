<img src="assets/icon.svg" width="64" height="64" alt="Texther logo">

# Texther

**Texther** is a 100% free, open-source (MIT), offline, telemetry-free all-in-one productivity plug-in for **Adobe Premiere Pro 2025+ (v25.0+)** on **Windows** and **macOS**.

* **Website:** https://buczkow-ski.github.io/texther/
* **Downloads (Windows `.exe` & macOS `.dmg`):** https://github.com/buczkow-ski/texther/releases

## Features (19 tools across 3 groups + MCP & Polish support)

* **TEXT:** Reels Captions (5-step wizard), offline Transcribe (99+ languages via `whisper.cpp` + `Silero VAD v5.1.2` with GPU acceleration via Vulkan/Metal), Caption Editor & Caption Sets, Animated Captions (`.mogrt`), Manual Animations (90 built-in recipes + Random + Bézier curves).
* **WORKFLOW:** Animations Library & unlimited User Library (`.prproj` sequence import, `ON TIMELINE` tracking, bulk MOGRT `Browse | Edit`), SearchBar command palette (`Ctrl+Space` / `Opt+Space`) + global shortcuts + `texther://` Stream Deck deep links + `.txmacro` macro builder, Cut Silence, Auto Censor (46 languages), Smart Paste Image, Automatic Adobe-aware Timer (54 currencies, Polish Excel CSV export), Notes with 27-language timestamp marker sync, Pre-export Scanner.
* **ANIMATOR:** Local 2D/Stabilize/4-Corner Planar Tracker, Visual Zoom & Infinity Zoom with live PiP preview & Auto SFX, Ease Keyframes Bézier editor, Speed Ramping, Anchor Control with Position compensation, Motion-to-Transform with real Shutter Angle motion blur.
* **Panel UX:** Split View up to 2×2 (4 simultaneous panes), Busy Indicator (Off / Banner / Glow), Host Theme Sync, full **Polish (pl-PL)** and **English (en)** localization.
* **Local MCP Server (Claude Code):** Opt-in local stdio MCP server (`TextherHelper mcp`) allowing AI agents to create, proofread, translate, restyle, and render captions with full user consent, permission levels, activity log, and undo.

## Privacy & Security

* **Zero telemetry, zero analytics, zero licensing DRM.**
* All speech recognition (`whisper.cpp` + `Silero VAD`), silence analysis, tracking, notes, and timer history run **100% locally on your computer**.
* The only outbound network calls are **explicit, user-initiated, SHA-256 verified** downloads of Whisper/Silero models and profanity lists.
* The local `TextherHelper` daemon binds strictly to `127.0.0.1` with a per-session 256-bit CSPRNG token stored in an owner-only `session.json`.
* MCP integration is **disabled by default** and requires explicit per-client approval. Note that text read by an external AI client (such as Claude Code) is transmitted by that client to its AI provider — Texther itself never sends data externally.

## Quick Start (Development)

```bash
npm ci
npm run lint
npm run typecheck
npm test
npm run build
npm run dev          # Opens interactive browser demo with Mock Premiere at http://localhost:5173/demo/
```

### Connecting Claude Code in Dev Mode (without Premiere Pro)

```bash
node scripts/mock-helper-server.mjs --port 47800 --dev-token
npm run dev -- --helper=server
claude mcp add texther-dev -- node scripts/texther-mcp-dev.mjs --data-dir <tempDataDir>
```

### Installing in Premiere Pro 2025+ (Dev)

```bash
npm run build
npm run debug:enable
npm run dev:link
# Restart Premiere Pro -> Window -> Extensions -> Texther
```

## Documentation

* [`PLAN.md`](PLAN.md) — Implementation roadmap, architecture checklist, and verification plan
* [`docs/FEATURES.md`](docs/FEATURES.md) — Complete specification of all 19 tools & Split View
* [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — CEP ⇄ ExtendScript ⇄ Native C++ IPC contracts
* [`docs/NATIVE_STACK.md`](docs/NATIVE_STACK.md) — C++20 `TextherHelper`, `whisper.cpp`/ggml, Silero VAD, miniaudio, Premiere SDK targets
* [`docs/UI_DESIGN.md`](docs/UI_DESIGN.md) — Premiere-native dark theme & amber design system
* [`docs/LOCALIZATION.md`](docs/LOCALIZATION.md) — Polish (pl-PL) & English localization spec
* [`docs/MCP_INTEGRATION.md`](docs/MCP_INTEGRATION.md) — Claude Code / MCP server specification
* [`docs/BUILD_AND_INSTALL.md`](docs/BUILD_AND_INSTALL.md) — Build scripts, CMake presets, Windows/macOS installers, CI
* [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md) — Open-source attributions and licences
