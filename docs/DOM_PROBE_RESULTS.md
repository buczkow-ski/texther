# Texther — Premiere Pro DOM Probe Results

> Populated during **Phase 18** (real Adobe Premiere Pro 25.x / 26.x / 27.x sessions on Windows and macOS) using `TX.probeReport()` (`Settings ▸ Diagnostics ▸ Run deep probe`).

## Premiere Pro 2027 (Windows x64) Live Environment Notes

- **Host tested:** Adobe Premiere Pro 2027 (v27.x, CEP 12 / `CSXS.12`) on Windows 11 x64 (`%APPDATA%\Adobe\CEP\extensions\com.texther.premiere` dev junction -> `dist/cep`).
- **CEP 12 Extension Boot:** `cep/CSXS/manifest.xml.tmpl` (`ExtensionManifest Version="12.0"`) intentionally omits `<ScriptPath>` and loads `dist/cep/jsx/texther.jsx` lazily via `$.evalFile` in `CepHost`. Panel, SearchBar, Animator, and Background extensions boot with Node.js enabled and remote DevTools ports `8088–8091` (dev `.debug` only; stripped from production ZIP and installers).
- **Native Helper Runtime (Windows x64 MSVC + Vulkan):** `cmake --preset win-msvc` + `cmake --install --config Release --component runtime --prefix dist/native` stages all 12 runtime binaries (`TextherHelper.exe`, `whisper.dll`, `ggml.dll`, `ggml-base.dll`, `ggml-vulkan.dll`, and 7× `ggml-cpu-*.dll` runtime-dispatched CPU backends). Native CTest suite passes 4/4 unit tests (`test_clipboard_dib`, `test_edl_mixer`, `test_silence`, `test_word_assembler`).
- **`Sequence.exportAsMediaDirect` return-value quirk:** Premiere Pro 25–27 typically returns `"No Error"` on success, while some host builds return numeric `0` (`noError`). `jsx/src/19_audio.jsx` therefore treats only `res === false` as explicit failure and validates actual output file creation on disk (`new File(outNative).exists`).
- **Pending live deep probe:** Automated `TX.probeReport()` capture for the remaining DOM capability flags, Polish STT WER benchmarks, and macOS host verification remain to be recorded after a full interactive Premiere Pro 2027 session with active footage.

## Capability Matrix

| Capability | Expected | Observed (Windows — PPro 2027) | Observed (macOS) | Premiere Build | Date | Fallback Verified |
|---|---|---|---|---|---|---|
| `qe` | `true` | _pending deep probe_ | _pending_ | 27.x (Win) | — | ☐ |
| `exportFramePng` | `true` | _pending deep probe_ | _pending_ | 27.x (Win) | — | ☐ |
| `razor` | `true` | _pending deep probe_ | _pending_ | 27.x (Win) | — | ☐ |
| `trackItemDisabled` | `true` | _pending deep probe_ | _pending_ | 27.x (Win) | — | ☐ |
| `trackIsSolo` | `true` | _pending deep probe_ | _pending_ | 27.x (Win) | — | ☐ |
| `captionsCreate` | `true` | _pending deep probe_ | _pending_ | 27.x (Win) | — | ☐ |
| `captionsRead` | `true` / `false` | _pending deep probe_ | _pending_ | 27.x (Win) | — | ☐ |
| `captionsRemove` | `false` / `true` | _pending deep probe_ | _pending_ | 27.x (Win) | — | ☐ |
| `mogrtImport` | `true` | _pending deep probe_ | _pending_ | 27.x (Win) | — | ☐ |
| `timeRemap` | `'keys'` / `'readonly'` / `'none'` | _pending deep probe_ | _pending_ | 27.x (Win) | — | ☐ |
| `interpolationTypes` | `true` | _pending deep probe_ | _pending_ | 27.x (Win) | — | ☐ |
| `bezierHandles` | `false` (constant) | `false` | `false` | 27.x (Win) | 2026-12-15 | ☑ (baked keys) |
| `effectMatchNames` | `true` | _pending deep probe_ | _pending_ | 27.x (Win) | — | ☐ |
| `externalObject` | `true` (when built) | _pending deep probe_ | _pending_ | 27.x (Win) | — | ☐ |

## Calibration Constants

- **Volume.Level mapping (`src/core/premiere/volume.ts`):** `db = 20 * log10(level) + 15` (0 dB ≈ `0.177828`), aligned with `jsx/src/19_audio.jsx` — _pending live PPro 2027 confirmation via deep probe_
- **Interpolation constants (`src/core/premiere/interp.ts`):** `linear=0, hold=4, bezier=5, time=6, timeTransitionStart=7, timeTransitionEnd=8` — _pending live PPro 2027 deep probe_
- **Polish STT WER (Phase 18 QA step 14):** Fast (`large-v3-turbo-q5_0`): _pending_ · Precise (`large-v3-q5_0`): _pending_

## Native Platform Verification Checklist {#native}

- [ ] Windows: Global hotkey `Ctrl+Space` opens SearchBar while Premiere Pro 2027 is foreground.
- [ ] Windows: Smart `Ctrl+V` pastes clipboard image when image is present, and passes through normal text/clip paste otherwise.
- [ ] Windows: `texther://` URI registration (`TextherHelper.exe uri "%1"`) routes deep links to the running daemon.
- [ ] macOS: Carbon global hotkey `Opt+Space` opens SearchBar without Accessibility permission.
- [ ] macOS: Accessibility prompt flow (`Settings ▸ Shortcuts ▸ Grant Accessibility…`) detects granted status within 2 s.
- [ ] macOS: `TextherHelper.app` receives `kAEGetURL` for `texther://` links via LaunchServices.
