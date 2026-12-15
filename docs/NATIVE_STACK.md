# Texther — Native C++20 Stack Blueprint

> Normative. This covers `native/`: the `TextherHelper` daemon and its libraries, the optional Premiere SDK targets, model management and OSS compliance. Wire formats come from [`ARCHITECTURE.md`](ARCHITECTURE.md) §4. Build commands are in [`BUILD_AND_INSTALL.md`](BUILD_AND_INSTALL.md).

---

## 1. Constraints & principles

* **Language:** C++20 (`cxx_std_20`). Objective-C++ (`.mm`) only in `*/mac/*` files. No C++23 library features (`std::expected`, `std::print`), so MSVC 19.38+, Apple Clang 15+ and Clang/Zig 17+ all work.
* **Allowed dependencies:** OS frameworks plus **exactly** these OSS libraries: `whisper.cpp` + `ggml` (MIT), `miniaudio` (public domain / MIT-0), and Silero VAD v5.1.2 weights in GGML form (MIT). Everything else (JSON, HTTP/WebSocket, SHA, base64, KLT, homography, thread pool, test harness) is written in-house under `native/libs/`. No FFmpeg, OpenCV, Boost, nlohmann, cpp-httplib, gtest or Qt.
* **Third-party acquisition:** CMake `FetchContent` from **pinned release tarball URLs with `URL_HASH SHA256=`**, declared in `native/cmake/versions.cmake`. Setting `FETCHCONTENT_SOURCE_DIR_WHISPER=<path>` (and the same for `MINIAUDIO`) lets an offline build use local copies. Third-party sources are never committed.
* **Error model:** `tx::Result<T>` (an expected-like type, `native/libs/tx_base/include/tx/base/result.hpp`) at library boundaries. Exceptions may be used internally but are caught at job and route boundaries. Nothing throws across a C ABI (`TX_ExtendScriptLib`, plug-ins).
* **Strings:** UTF-8 `std::string` everywhere. `tx::to_wide` / `tx::from_wide` only at Win32 call sites. Paths are `std::filesystem::path` and built with `path(std::u8string)` on Windows.
* **Threads:** `std::jthread` + `std::stop_token` for cancellation-aware workers. `tx::CancelToken` wraps an `std::atomic<bool>` and is passed into every long operation.
* **Warnings:** Texther targets use `/W4 /permissive- /utf-8 /Zc:__cplusplus` (MSVC) or `-Wall -Wextra -Wpedantic -Wconversion -Wshadow` (Clang). CI adds `-Werror` / `/WX`. Third-party targets get no extra warnings.

---

## 2. Directory layout

```
native/
  CMakeLists.txt                     root: options, subdirs, install rules
  CMakePresets.json                  win-msvc, win-clangcl, win-zig-local, mac-arm64, mac-x64, mac-universal (meta), ci-*
  cmake/
    versions.cmake                   pinned URLs + SHA256 (whisper.cpp, miniaudio)
    TextherOptions.cmake             option() declarations (see §3)
    TextherWarnings.cmake            tx_set_warnings(target)
    ThirdParty.cmake                 FetchContent + ggml/whisper option forcing
    PremiereSdk.cmake                SDK discovery, PiPL resource helpers (§8)
    MacBundle.cmake                  Info.plist generation, codesign hooks
    toolchains/zig-x86_64-windows-gnu.cmake   local dev toolchain (§12)
  libs/
    tx_base/      result, log, json, strings/utf, fs (atomic write), time, uuid, base64, crypto (sha1/sha256/random via OS), thread_pool, cancel
    tx_net/       socket (Winsock/BSD), http_parser, http_server, router, websocket, http_client (WinHTTP/NSURLSession)
    tx_audio/     decoder (iface), miniaudio_decoder, mf_decoder (win), avf_decoder (mac), resample, edl_mixer, wav_writer, peaks, silence, breath
    tx_stt/       whisper_engine, word_assembler, vad, chunker, model_registry, model_download
    tx_vision/    image (Gray32f/RGBA8), resize, blur, pyramid, features (Shi-Tomasi), klt, ransac, homography, similarity, tracker, alpha_bounds, banner_detect
    tx_video/     frame_source (iface), mf_frame_source (win), avf_frame_source (mac), png_sequence_source
    tx_image/     png_codec (WIC / ImageIO)
    tx_platform/  include/tx/platform/*.hpp (interfaces) + win/*.cpp + mac/*.mm
  helper/
    src/main.cpp                     CLI dispatcher
    src/cli/*.cpp                    serve | uri | models | transcribe | silence | track | version
    src/app/daemon.cpp/.hpp          server bootstrap, session.json, lifetime
    src/app/scheduler.cpp/.hpp       heavy/light queues, JobRegistry, result LRU
    src/app/events.cpp/.hpp          WS broadcast hub (throttling)
    src/app/jobs/*.cpp               transcribe, silence, peaks, track, render_audio, model_download, analyze_image
    src/api/routes.cpp               route table → handlers
    src/api/types.hpp/.cpp           to_json/from_json for every ARCHITECTURE §4.5 type
    src/api/auth.cpp                 token, Host/Origin checks
    src/api/routes_mcp.cpp           /v1/mcp/* call broker (MCP_INTEGRATION §3.2)
    src/mcp/{relay,jsonrpc,stdio,versions}.{hpp,cpp}   `TextherHelper mcp` stdio relay (§9.5)
    resources/win/TextherHelper.rc, app.manifest, texther.ico
    resources/mac/Info.plist.in, entitlements.plist, AppIcon.icns
  premiere/                          only if TEXTHER_BUILD_PREMIERE_SDK_PLUGINS=ON (or the ES lib standalone option)
    sdk_shim/include/tx_sdk_shim.h   the ONLY file including PrSDK headers
    control_surface/                 TX_ControlSurface
    importer/                        TextherImporter
    extendscript_lib/                TX_ExtendScriptLib
  tests/
    tx_test.hpp                      header-only micro test framework
    test_*.cpp                       one executable per area, registered with CTest
    data/                            tiny synthetic fixtures (generated at test time where possible)
```

---

## 3. CMake options & targets

| Option | Default | Effect |
|---|---|---|
| `TEXTHER_BUILD_HELPER` | ON | `TextherHelper` + libs |
| `TEXTHER_BUILD_TESTS` | ON | `native/tests` + CTest |
| `TEXTHER_GPU` | `AUTO` | `AUTO` → Windows: `VULKAN` if `find_package(Vulkan COMPONENTS glslc)` succeeds, else `NONE`; macOS: `METAL`. Explicit `VULKAN` / `METAL` / `NONE` |
| `TEXTHER_GGML_CPU_VARIANTS` | ON (Windows), OFF (mac) | `GGML_BACKEND_DL=ON`, `GGML_CPU_ALL_VARIANTS=ON`, `BUILD_SHARED_LIBS=ON` for ggml (runtime CPU dispatch) |
| `TEXTHER_BUILD_PREMIERE_SDK_PLUGINS` | OFF | Builds `TX_ControlSurface`, `TextherImporter`, `TX_ExtendScriptLib`. Requires `PREMIERE_SDK_ROOT` (cache PATH). Configure fails with a clear message if it is missing or invalid |
| `TEXTHER_BUILD_ES_LIB_STANDALONE` | OFF | Builds only `TX_ExtendScriptLib` against Texther's clean-room ABI header (§8.4) without the SDK. Used by CI to keep it compiling |
| `TEXTHER_PORTABLE_ONLY` | OFF | Builds only the OS-independent libs (`tx_base`, `tx_net`, `tx_audio` miniaudio path, `tx_vision`, `tx_stt` word assembler/chunker) + their tests. Used for Linux sanitizer CI |
| `TEXTHER_WERROR` | OFF (CI: ON) | Warnings as errors on Texther targets |
| `TEXTHER_SANITIZE` | `""` | `address;undefined` (Clang/macOS debug only) |

ggml/whisper option forcing in `ThirdParty.cmake` (set as `CACHE … FORCE` before `FetchContent_MakeAvailable`):

```cmake
set(WHISPER_BUILD_EXAMPLES OFF) ; set(WHISPER_BUILD_TESTS OFF) ; set(WHISPER_BUILD_SERVER OFF)
set(WHISPER_CURL OFF)           ; set(WHISPER_SDL2 OFF)        ; set(WHISPER_FFMPEG OFF)
set(GGML_NATIVE OFF)            # portable binaries
set(GGML_OPENMP OFF)            # ggml threadpool; avoids shipping vcomp/libomp
if(TEXTHER_GPU STREQUAL "VULKAN") set(GGML_VULKAN ON) endif()
if(TEXTHER_GPU STREQUAL "METAL")  set(GGML_METAL ON) ; set(GGML_METAL_EMBED_LIBRARY ON) endif()
if(APPLE) set(GGML_ACCELERATE ON) ; set(GGML_BLAS ON) ; set(GGML_BLAS_VENDOR Apple) endif()
if(TEXTHER_GGML_CPU_VARIANTS) set(GGML_BACKEND_DL ON) ; set(GGML_CPU_ALL_VARIANTS ON) ; set(BUILD_SHARED_LIBS ON) endif()
```

Targets (static unless noted): `tx_base`, `tx_net`, `tx_audio`, `tx_stt` (links `whisper`), `tx_vision`, `tx_video`, `tx_image`, `tx_platform`, the executable `TextherHelper` (macOS: `MACOSX_BUNDLE`, output `TextherHelper.app`), tests `tx_test_*`, and gated `TX_ControlSurface` (MODULE), `TextherImporter` (MODULE), `TX_ExtendScriptLib` (SHARED/MODULE).

Dependency graph (it must stay acyclic; `tests/arch` checks `target_link_libraries` via a CMake `--graphviz` dump in CI):

```
tx_base ← tx_net, tx_image, tx_platform, tx_audio, tx_vision
tx_audio ← tx_stt (also whisper)      tx_image ← tx_video, tx_vision
tx_video ← tx_vision(tracker uses frame_source iface only through helper jobs)
helper ← all
```

`install()` layout (consumed by the CEP packager, `scripts/package-cep.mjs`):

```
<prefix>/bin/win-x64/TextherHelper.exe, whisper.dll, ggml*.dll (incl. ggml-cpu-*.dll, ggml-vulkan.dll)
<prefix>/bin/macos/TextherHelper.app/…        (universal; dylibs inside Contents/Frameworks if shared)
<prefix>/bin/<plat>/TX_ExtendScriptLib.(dll|framework)
<prefix>/premiere-plugins/<plat>/TX_ControlSurface.(prm|bundle), TextherImporter.(prm|bundle)
```

---

## 4. Speech-to-text (`tx_stt`)

### 4.1 Versions & models
* `whisper.cpp`: pinned to a release tag **≥ v1.7.6**. That is the first release with the integrated Silero VAD API (`whisper_vad_*`, `whisper_full_params.vad*`). The exact tag, tarball URL and SHA256 are recorded in `versions.cmake`, and the implementer pins the newest release available at implementation time whose CI is green. ggml comes vendored inside whisper.cpp; do **not** fetch ggml separately.
* Models (GGML, MIT-licensed weights):

| Model id | File | Approx. size | Role |
|---|---|---|---|
| `whisper-large-v3-turbo-q5_0` | `ggml-large-v3-turbo-q5_0.bin` | ≈ 0.55 GB | "Fast" |
| `whisper-large-v3-q5_0` | `ggml-large-v3-q5_0.bin` | ≈ 1.1 GB | "Precise" |
| `silero-vad-v5.1.2` | `ggml-silero-v5.1.2.bin` | ≈ 0.9 MB | VAD |
| `whisper-tiny-en-dev` *(dev/CI only, never shipped)* | `ggml-tiny.en.bin` | ≈ 75 MB | smoke tests |

### 4.2 `WhisperEngine`
```cpp
namespace tx::stt {
struct EngineOptions { std::filesystem::path model; std::optional<std::filesystem::path> vadModel;
                       Device device = Device::Auto; int gpuIndex = 0; int threads = 0; bool dtw = true; ModelKind kind; };
struct TranscribeOptions { std::string language = "auto"; bool translate = false; int beamSize = 1; int bestOf = 5;
                           std::string initialPrompt; VadOptions vad; bool emitPartial = true; };
struct Progress { float fraction; std::string_view stage; };
class WhisperEngine {
public:
  static Result<std::unique_ptr<WhisperEngine>> load(const EngineOptions&);   // falls back to CPU if GPU init fails (logs + flag)
  Result<Transcript> transcribe(std::span<const float> pcm16kMono, double timelineOffsetSec, const TranscribeOptions&,
                                const std::function<void(Progress)>& onProgress,
                                const std::function<void(std::span<const Segment>)>& onSegments,
                                const CancelToken&);
  BackendInfo backend() const;                 // cpu | vulkan | metal + device name
};
}
```

Context parameters:
* `whisper_context_default_params()`, then `use_gpu = device != Cpu`, `gpu_device = gpuIndex`.
* `dtw_token_timestamps = dtw`, `dtw_aheads_preset = WHISPER_AHEADS_LARGE_V3_TURBO` (turbo) or `WHISPER_AHEADS_LARGE_V3` (precise).
* `flash_attn = !dtw && gpu`, because DTW is incompatible with flash attention in whisper.cpp. The engine logs which mode it used.

Backend loading:
* With `GGML_BACKEND_DL`, call `ggml_backend_load_all_from_path(<exeDir>)` once at start-up, before any context is created.
* Enumerate devices with `ggml_backend_dev_count/ggml_backend_dev_get/ggml_backend_dev_type` for `HealthInfo.gpus`.

Full parameters:
* Strategy: `whisper_full_default_params(beamSize > 1 ? WHISPER_SAMPLING_BEAM_SEARCH : WHISPER_SAMPLING_GREEDY)`. "Precise" defaults to beam 5; "Fast" uses greedy with `best_of = 5`.
* Language: `language = "auto"` → `detect_language = false` (auto is handled inside full) and `language = nullptr`/`"auto"` per the pinned API.
* Timing and text: `translate`, `token_timestamps = true`, `no_timestamps = false`, `print_* = false`, `suppress_blank = true`, `suppress_nst = true`.
* Fallback thresholds: `temperature = 0`, `temperature_inc = 0.2`, `entropy_thold = 2.4`, `logprob_thold = -1.0`, `no_speech_thold = 0.6`.
* Prompt: `initial_prompt = initialPrompt.c_str()` (max 224 tokens; truncated).
* `n_threads = threads ? threads : max(1, physicalCores - 1)`.
* VAD: `vad = vad.enabled`, `vad_model_path`, `vad_params = whisper_vad_default_params()` overridden with `threshold`, `min_speech_duration_ms`, `min_silence_duration_ms`, `speech_pad_ms`, `max_speech_duration_s = 30`.
* Callbacks: `progress_callback` (scaled by the chunk), `new_segment_callback` (collects new segments → `onSegments`), `abort_callback` (returns `cancel.requested()`), and `encoder_begin_callback` (also checks cancel).

### 4.3 Word assembly (`word_assembler.cpp`; pure and unit-tested with synthetic token streams)
For each segment `i` and token `j`:
* Skip tokens with `id >= whisper_token_eot(ctx)` (specials) and `[_BEG_]`/timestamp tokens.
* `text = whisper_full_get_token_text`, `data = whisper_full_get_token_data` (`t0`, `t1` in 10 ms units, `t_dtw`, `p`).
* **Word boundary rule:** a token whose text starts with `' '` begins a new word. For no-space scripts (language ∈ {zh, ja, th, lo, km, my, yue}) every token that is not pure punctuation begins a new word. Pure-punctuation tokens (Unicode category P*) attach to the previous word as `trail`, or to the next as `lead` for opening brackets and quotes.
* Timing: with DTW, `word.start = t_dtw(first token)` and `word.end = min(t_dtw(first token of next word), t1(last token), segment.t1)`. Without DTW, use `t0` / `t1`. Enforce `end ≥ start + 0.02 s` and monotonic starts (fix inversions by clamping to the previous end). Add `timelineOffsetSec`.
* `p` = mean token probability, `text` = trimmed UTF-8. Byte-level BPE partial UTF-8 sequences are buffered until valid, so a word never splits inside a code point.

### 4.4 Long audio chunking (`chunker.cpp`)
Audio over 20 min is split into chunks of about 15 min. Each boundary is placed at the **longest VAD silence within ±30 s** of the nominal point (VAD probabilities from `whisper_vad_detect_speech` over the whole file; this is cheap). Each chunk is transcribed with `prompt_tokens` = the last 64 text tokens of the previous chunk (continuity) and offset by its start time. Progress is weighted by chunk duration. Peak memory stays below ≈ 300 MB plus the model. Words duplicated in overlap are impossible because chunks do not overlap.

### 4.5 Model registry & download (`model_registry.cpp`, `model_download.cpp`)
* At build time, CMake `configure_file` embeds `models/manifest.json` into `models_manifest.inc` (a string literal). At runtime the registry parses it, so the helper and `scripts/models.py` share one manifest.
* Download through `tx::net::HttpClient` (WinHTTP with `WINHTTP_FLAG_SECURE`; NSURLSession). It writes to `<modelsDir>/<file>.part`, resumes with `Range` when the `.part` exists, and streams a SHA-256 (BCrypt / CommonCrypto). It verifies **size and hash**, `fsync`s, then renames atomically. Progress events are throttled. Cancel deletes nothing (resume is possible later). Redirects are allowed only to `https://` URLs (Hugging Face uses a CDN redirect). The User-Agent is the generic `TextherHelper/<version>`.
* `sha256` values in the manifest are filled in by maintainers with `python scripts/models.py record-hashes` after a trusted download, and committed. Until then the helper reports `verified: 'unknown-hash'`, the UI shows a yellow badge, and CI fails the `release` workflow if any shipped model hash is empty.

---

## 5. Audio (`tx_audio`)

### 5.1 Decoding (zero FFmpeg)
```cpp
struct AudioInfo { double durationSec; int sampleRate; int channels; std::string codec; };
class Decoder { public: virtual ~Decoder() = default;
  virtual Result<AudioInfo> open(const std::filesystem::path&, int stream) = 0;
  virtual Result<size_t> read(std::span<float> interleaved, double& posSec) = 0;  // native rate & channels
  virtual Result<void> seek(double sec) = 0; };
Result<std::unique_ptr<Decoder>> openBestDecoder(const std::filesystem::path&, int stream = 0);
```
Selection order by extension or sniffing:
1. **miniaudio** `ma_decoder` for `wav/flac/mp3` (fast, exact seek).
2. **Windows:** Media Foundation `IMFSourceReader` (`MFCreateSourceReaderFromURL`, output `MFAudioFormat_Float`) for `mp4 mov m4a aac wma mxf*` and anything MF can open (*MXF depends on installed MF codecs).
3. **macOS:** `AVAssetReader` + `AVAssetReaderAudioMixOutput` (LinearPCM float32 interleaved, native rate) for `mov mp4 m4a aac aif aiff caf mxf*`.

If every decoder fails → `DECODE_FAILED` with the path, and the panel offers the Premiere-render fallback (FEATURES §2.7). MF is started once per process with `MFStartup(MF_VERSION, MFSTARTUP_LITE)` and COM is initialised `COINIT_MULTITHREADED` per worker thread.

### 5.2 EDL mixdown (`edl_mixer.cpp`)
Input is `AudioEdl` (ARCHITECTURE §3.4). Output is a mono `float` vector at `targetRate` (16,000 for STT; `edl.sampleRate` for render-audio).

For each clip:
1. Open the decoder (LRU cache of 4) and seek to `srcInSec`.
2. Decode `srcOutSec − srcInSec` seconds.
3. Downmix per `channel` (`mix` = average of all channels).
4. Resample with `ma_resampler` (linear filter order 4 for STT; `ma_resample_algorithm_linear` with LPF).
5. Apply `gainDb`.
6. Sum into the timeline buffer at `(timelineStartSec − range.startSec) × rate`.

Clips with `speed != 1` are rejected upstream. Finally a **soft limiter** applies if `|x| > 1` (`x / (1 + |x| − 1)` piecewise; tested). Memory bound: 3 h × 16 kHz × 4 B ≈ 691 MB is too large, so for ranges over 20 min the mixer **streams** the output in 60-second blocks to the consumer (the chunker pulls blocks).

### 5.3 Silence & breath detection (`silence.cpp`, `breath.cpp`; pure DSP, unit-tested with synthetic signals)
Parameters come from `SilenceRequest` (ARCHITECTURE §4.5).
1. **Envelope:** 20 ms Hann window, 10 ms hop, `db = 20·log10(rms + 1e-10)`, computed on the 16 kHz mono mix.
2. **Noise floor** `nf` = 10th percentile of frames with `db > −100`. **Speech level** `sp` = 90th percentile.
3. **Auto threshold:** `thr = nf + clamp(0.35 · (sp − nf), 6, 18)` dB. Manual mode uses `thresholdDb`.
4. **Hysteresis state machine:** enter silence when `db < thr` continuously for ≥ `minSilenceMs`; leave when `db > thr + 3` for ≥ 30 ms. Emit a silence range from the first quiet frame to the last.
5. **VAD gate** (`useVad`): run Silero (`whisper_vad_detect_speech`; 512-sample chunks = 32 ms at 16 kHz). A silence frame also requires `p_speech < 0.35`, which prevents cutting soft speech. Range confidence = `1 − mean(p_speech)`.
6. **Breaths** (`detectBreaths`): candidates are non-silent spans with `p_speech < 0.2`, `thr ≤ meanDb ≤ thr + 20`, duration in `[breathMinMs, breathMaxMs]`, zero-crossing rate > 0.15 and spectral flatness > 0.30 (256-point FFT per 16 ms; in-house radix-2 FFT in `tx_audio/fft.hpp`). Confidence = a logistic of the normalised features.
7. **Envelope output** is decimated by max-pooling to ≤ 20,000 points.

### 5.4 Peaks (`peaks.cpp`)
Per output bucket (`pointsPerSecond`), compute `peak = max|x|` and `rms`, normalised 0..1. Used for library waveforms and for Zoom Auto-SFX alignment (peak offset = argmax of the RMS envelope in the first 60% of the SFX).

### 5.5 WAV writer
16/24-bit PCM or 32-bit float, RIFF/RF64 for files > 4 GB. Used by `render-audio` and tests. The panel generates the beep WAV in TS (`src/core/audio/wav.ts`), so this is not on the censor path.

---

## 6. Vision: tracker (`tx_vision`, `tx_video`)

### 6.1 Frame sources (`tx_video`)
```cpp
struct Frame { int64_t index; double timeSec; int width, height; std::vector<uint8_t> bgra; };
class FrameSource { public: virtual ~FrameSource() = default;
  virtual Result<VideoInfo> open(const std::filesystem::path&) = 0;            // fps, duration, w, h, pixelAspect
  virtual Result<void> seek(double sec) = 0;                                   // lands exactly: decode forward from keyframe
  virtual Result<std::optional<Frame>> next() = 0; };                           // sequential decode
```
* **Windows `MfFrameSource`:** `IMFSourceReader` with `MF_SOURCE_READER_ENABLE_VIDEO_PROCESSING = TRUE`, output `MFVideoFormat_RGB32`. `SetCurrentPosition` in 100 ns units, then decode until `sampleTime ≥ target − halfFrame`. Respects `MF_MT_DEFAULT_STRIDE` (bottom-up when negative).
* **macOS `AvfFrameSource`:** `AVAssetReaderTrackOutput` (`kCVPixelFormatType_32BGRA`), with `timeRange` set for seeks and `alwaysCopiesSampleData = NO`. Single frames for `media/frame` use `AVAssetImageGenerator` with zero tolerances and `appliesPreferredTrackTransform = YES`.
* **`PngSequenceSource`:** reads `dir/pattern` (e.g., `frame_%05d.png`) through `tx_image` (WIC/ImageIO). This is the universal fallback when the codec is unsupported (ProRes on Windows, BRAW, R3D…). The panel fills the folder via `sequence.exportFramePng` per frame.

### 6.2 Pre-processing
BGRA → luma (Rec.709) float [0,1], then area resize to `analysisWidth` (default 960), then Gaussian σ = 0.8, then a pyramid of `pyramidLevels` levels (5-tap binomial blur + 2× decimation). Scharr gradients are computed per level. All buffers come from a per-job arena (no per-frame allocation after warm-up).

### 6.3 Algorithms
* **Features:** Shi-Tomasi minimum eigenvalue on a 5×5 structure tensor, quality 0.01 × max, minimum distance 7 px, top `maxFeatures` inside the ROI or quad, sub-pixel refinement by quadratic fit.
* **Pyramidal Lucas–Kanade:** window `winSize` (21), ≤ 30 iterations, ε = 0.01 px, coarse-to-fine, bilinear sampling, eigenvalue rejection (< 1e-4).
  * **Forward–backward check:** track t→t+1 and back; drop if the error exceeds `fbErrorPx`.
  * **NCC check:** drop if the 11×11 patch NCC < 0.8.
* **Point mode:** the user point is tracked directly by LK on its own patch **and** predicted by the median displacement of inlier features in its search box. If the two disagree by more than 2 px, the median prediction wins and LK is re-run from it. Confidence = `inlierRatio × ncc`.
* **Planar mode:** features inside the quad (shrunk 5% to avoid edges).
  * Each frame: estimate `H_{t-1→t}` via RANSAC — normalised 4-point DLT minimal solver, adaptive iterations (99.5% confidence, max 1,000), threshold `ransacPx`, **fixed seed** for determinism — then refine by normalised DLT plus 5 Levenberg–Marquardt iterations on reprojection error over the inliers.
  * Accumulate `H_t = H_{t-1→t} · H_{t-1}` and set `quad_t = H_t(quad_0)`.
  * Re-detect features inside `quad_t` when the inlier count drops below 50% of the initial count.
  * **Drift correction** every 10 frames: warp the reference patch with `H_t`, align it to the current frame by LK on 16 grid points, and correct `H_t`.
* **Stabilize:** a 4-DOF similarity per frame (Umeyama least squares inside RANSAC) for frame t−1→t, accumulated to frame-to-reference `(tx, ty, rot, scale)`. Smoothing and correction happen **in TS** (`src/core/tracker/stabilize.ts`), which keeps them testable and interactive.
* **Lost track:** fewer than 6 inliers (planar or stabilize) or confidence < 0.2 for 3 consecutive frames → `ok:false` from then on, `lostAtFrame` is set, and the job ends successfully with a partial result.
* **Output coordinates** are normalised to the source frame (0..1, origin top-left), independent of the analysis resolution. `homography` is expressed in normalised coordinates.

### 6.4 Image analysis jobs
* `alphaBounds`: decode via WIC/ImageIO (PNG, TIFF, PSD (flattened composite; ImageIO supports PSD and WIC needs a PSD codec, otherwise `UNSUPPORTED`), WebP where the OS supports it). Returns the tight bbox of pixels with alpha > 8/255 as `{x, y, w, h}` in px plus the image size.
* `histogram`: luma histogram (256 bins), used by Scanner diagnostics.
* `bannerDetect`: heuristic for Premiere's "analysis required" overlay in an exported frame. It looks for a large, centred, horizontally elongated region (≥ 40% width, 6–20% height) of near-uniform dark translucent fill with high-contrast text edges inside (edge density > threshold). Returns `{ detected: boolean, confidence: 0..1, box }`. It is documented as a heuristic and needs calibration on real frames (PLAN phase 15).

### 6.5 Performance targets (acceptance, measured by `TextherHelper track --bench`)
At 960-px analysis on a 4-core 2020-era CPU, excluding decode: point mode ≥ 120 fps, planar ≥ 60 fps, stabilize ≥ 80 fps.

---

## 7. Platform adapters (`tx_platform`)

Each interface lives in `include/tx/platform/<name>.hpp` with `win/<name>_win.cpp` and `mac/<name>_mac.mm`. Implementations that run message loops own a dedicated thread (Windows: a message-only window `HWND_MESSAGE`; macOS: dispatch to the main run loop, which the helper runs via `[NSApplication sharedApplication]` + `run` in `serve` mode with `LSUIElement=YES`).

| Interface | Windows | macOS | Permission |
|---|---|---|---|
| `paths` | `SHGetKnownFolderPath(FOLDERID_RoamingAppData/LocalAppData)` | `NSFileManager URLsForDirectory` (ApplicationSupport, Caches, Library/Logs) | – |
| `process` (parent watch, single instance, exe dir, physical cores) | `OpenProcess(SYNCHRONIZE)` + `WaitForSingleObject`; named mutex `Local\TextherHelper-<SID>`; `GetLogicalProcessorInformationEx` | `kqueue EVFILT_PROC NOTE_EXIT`; `flock`; `sysctlbyname("hw.physicalcpu")` | – |
| `security` (owner-only files, random, sha) | `SetNamedSecurityInfoW` protected DACL; `BCryptGenRandom`; BCrypt SHA-1/256 | `chmod 0600/0700`; `SecRandomCopyBytes`; `CC_SHA1/CC_SHA256` | – |
| `hotkeys` | `RegisterHotKey` on the message window thread (`MOD_NOREPEAT`); dynamic (un)registration when Premiere focus changes, for `premiere-foreground` scope | Carbon `RegisterEventHotKey` + `InstallEventHandler(GetApplicationEventTarget(), kEventHotKeyPressed)` | none |
| `keyboard_hook` (Smart Paste) | `SetWindowsHookExW(WH_KEYBOARD_LL)` on its own thread, installed only while Premiere is foreground and the feature is enabled; decision logic as in FEATURES §10.2; callback < 1 ms | *n/a* | – |
| `clipboard` | `AddClipboardFormatListener`; read `CF_DIBV5` → WIC `GUID_ContainerFormatPng` encoder (alpha honoured from the V5 mask), or the registered `"PNG"` format bytes directly | `NSPasteboard.generalPasteboard`; `changeCount` polled every 250 ms; `public.png` direct, `public.tiff` → `NSBitmapImageRep representationUsingType:NSBitmapImageFileTypePNG` | – |
| `focus_watcher` + idle | `SetWinEventHook(EVENT_SYSTEM_FOREGROUND, WINEVENT_OUTOFCONTEXT)`; `QueryFullProcessImageNameW`; `GetWindowTextW`; `GetLastInputInfo` | `NSWorkspace didActivateApplicationNotification`; bundle id; `CGEventSourceSecondsSinceLastEventType`; titles via `AXUIElement` **only if** Accessibility is granted (optional) | optional AX |
| `ui_focus` (is a text field focused?) | UI Automation `IUIAutomation::GetFocusedElement` → `UIA_ControlTypePropertyId ∈ {Edit, Document}`; refreshed every 100 ms while Premiere is foreground | *n/a* | – |
| `keystroke` | `SendInput` (scan codes, `KEYEVENTF_SCANCODE`) | `CGEventCreateKeyboardEvent` + `CGEventPostToPid(premierePid)` | macOS: **Accessibility** |
| `permissions` | `not-required` | `AXIsProcessTrustedWithOptions({kAXTrustedCheckOptionPrompt: prompt})` | – |
| `uri_scheme` | `HKCU\Software\Classes\texther` — `(Default)="URL:Texther Protocol"`, `URL Protocol=""`, `DefaultIcon="<exe>,0"`, `shell\open\command\(Default)="\"<exe>\" uri \"%1\""` | `CFBundleURLTypes` in Info.plist (`CFBundleURLSchemes=[texther]`); `NSAppleEventManager setEventHandler… forEventClass:kInternetEventClass andEventID:kAEGetURL` | – |
| `fonts` | DirectWrite `IDWriteFactory::GetSystemFontCollection` (family names in the user locale, falling back to `en-us`) | `CTFontManagerCopyAvailableFontFamilyNames` + `CTFontDescriptor` styles | – |
| `http_client` (downloads only) | WinHTTP | `NSURLSession` (ephemeral, no cookies or cache) | – |
| `png_codec` | WIC | ImageIO (`CGImageSource`/`CGImageDestination`) | – |

**Adobe app identification** (`focus_watcher`):

| AdobeAppId | Windows exe (case-insensitive) | macOS bundle id prefix |
|---|---|---|
| premiere | `Adobe Premiere Pro.exe` | `com.adobe.PremierePro` |
| aftereffects | `AfterFX.exe` | `com.adobe.AfterEffects` |
| photoshop | `Photoshop.exe` | `com.adobe.Photoshop` |
| illustrator | `Illustrator.exe` | `com.adobe.illustrator` |
| audition | `Adobe Audition.exe` | `com.adobe.Audition` |
| mediaencoder | `Adobe Media Encoder.exe` | `com.adobe.ame` |

The prefixes are verified on real machines in phase 15. Beta apps (`Adobe Premiere Pro (Beta).exe`, `com.adobe.PremiereProBeta…`) map to the same ids.

---

## 8. Adobe Premiere Pro SDK integration (optional targets)

### 8.1 Discovery (`cmake/PremiereSdk.cmake`)
```cmake
set(PREMIERE_SDK_ROOT "" CACHE PATH "Root of the Adobe Premiere Pro C++ SDK (contains Examples/Headers)")
find_path(PRSDK_HEADERS PrSDKImport.h HINTS "${PREMIERE_SDK_ROOT}/Examples/Headers" NO_DEFAULT_PATH)
if(TEXTHER_BUILD_PREMIERE_SDK_PLUGINS AND NOT PRSDK_HEADERS)
  message(FATAL_ERROR "TEXTHER_BUILD_PREMIERE_SDK_PLUGINS=ON but PrSDKImport.h not found under PREMIERE_SDK_ROOT='${PREMIERE_SDK_ROOT}'.\n"
                      "Download the Premiere Pro SDK from Adobe Developer, then pass -DPREMIERE_SDK_ROOT=<path>.")
endif()
```
* The SDK is **never committed** and never redistributed. `.gitignore` contains `/sdk/`, and the docs say to place it outside the repo or under the ignored `sdk/`.
* `tx_sdk_shim.h` is the only header that includes `PrSDK*.h`. Plug-in code includes the shim, so SDK version drift is fixed in one place.
* **PiPL resources:**
  * Windows: a custom command preprocesses `<plugin>.r` with the C preprocessor (`cl /EP` or `clang-cl /EP`) using the SDK `Examples/Headers` includes, runs the SDK's `PiPLtool.exe` (found under `${PREMIERE_SDK_ROOT}/Examples/Resources/`, path overridable via `PRSDK_PIPLTOOL`) to produce `<plugin>PiPL.rc`, and compiles that into the module. The output suffix is `.prm`.
  * macOS: `Rez` (`xcrun Rez -d __MACH__ -useDF -i <headers> -o <bundle>/Contents/Resources/<plugin>.rsrc`). The bundle has `CFBundlePackageType=eFKT` (MediaCore plug-in convention per the SDK samples) and a `.bundle` suffix.
* **Install location** (installer step, optional component "Premiere accelerators"):
  * Windows `%CommonProgramFiles%\Adobe\Common\Plug-ins\7.0\MediaCore\Texther\`
  * macOS `/Library/Application Support/Adobe/Common/Plug-ins/7.0/MediaCore/Texther/`

### 8.2 `TextherImporter` (synthetic media `.txsynth`)
`.txsynth` is a UTF-8 JSON descriptor:
```json
{ "format": "texther.synth", "version": 1, "kind": "tone",
  "durationSec": 10,
  "video": { "width": 1920, "height": 1080, "fps": 30, "color": "#000000", "color2": "#FFFFFF", "angleDeg": 90 },
  "audio": { "sampleRate": 48000, "channels": 2, "freqHz": 1000, "levelDbfs": -14 } }
```
`kind ∈ { tone, silence, solid, gradient }` (`tone` and `silence` are audio-only; `solid` and `gradient` are video-only).

Importer entry `xImportEntry(csSDK_int32 selector, imStdParms*, void* param1, void* param2)` handles:
* `imInit`: declare `canOpen`, no `addToMenu`, and `avoidAudioConform = true` for `tone`.
* `imGetIndFormat`: extension `txsynth`, description "Texther Synthetic Media".
* `imOpenFile8`, `imQuietFile`, `imCloseFile`: parse the JSON into `SynthDesc` with Texther's own JSON parser from `tx_base`, linked statically.
* `imGetInfo8`: video/audio presence, size, rate, duration.
* `imGetIndPixelFormat`: BGRA_4444_8u.
* `imGetSourceVideo`: fill `PPix` through the PPix suite with a solid colour or a linear gradient.
* `imImportAudio7`: generate float samples, sine with a 5 ms fade in/out.
* `imGetTimeInfo8`, `imGetPrefs8`: no prefs.
* `imShutdown`.

The generation code (`synth_core.cpp`) is SDK-independent and unit-tested. Only `importer_glue.cpp` touches SDK types.

### 8.3 `TX_ControlSurface` (command bridge)
**Purpose:** let the SearchBar run Premiere commands that ExtendScript cannot reach, and offer transport (play/stop) for Auto Censor auditioning.
* Built from the SDK's control-surface sample structure. All SDK calls are confined to `cs_sdk_glue.cpp`, which exposes `struct CsHost { bool executeCommand(std::string_view id); bool play(); bool stop(); std::vector<std::string> availableCommands(); }`.
* `cs_core.cpp` (SDK-independent, unit-tested) runs a worker thread that long-polls the helper: `GET /v1/cs/poll?wait=25` returns `{ requests: [{ reqId, op: 'command' | 'play' | 'stop' | 'list', commandId? }] }`. Results go back via `POST /v1/cs/result { reqId, ok, error? }`. The token comes from `session.json`, read with the same path logic as the helper. Backoff is 2 s while the helper is down.
* **Helper endpoints** (protocol 1 additions, also listed in ARCHITECTURE §4.4): `POST /v1/cs/request {op, commandId?}` → waits ≤ 3 s for the plug-in's result → `{ executed: boolean }` or `UNSUPPORTED` (no plug-in registered in the last 30 s). `GET /v1/cs/status` → `{ connected, commands: string[] }`.
* **Verification gate:** which operations the supplied SDK exposes (command execution versus transport only) is confirmed against the SDK headers when the target is first built. Unsupported operations return `false`, and the panel's command tiers fall through to `kys` (FEATURES §7.2). This is risk **R5** in PLAN.

### 8.4 `TX_ExtendScriptLib` (ExternalObject)
Implements the documented ExtendScript External Object C interface. The header is either the SDK-provided one (if found under `PREMIERE_SDK_ROOT`) or Texther's clean-room `include/tx_es_abi.h`, written from Adobe's public *JavaScript Tools Guide* description:
```c
extern "C" {
  TX_ES_API long        ESGetVersion(void);                       // 0x00010000
  TX_ES_API char*       ESInitialize(TaggedData* argv, long argc); // returns "hashFile_si,fileSize_s,nowMicros,jsonQuote_s,version"
  TX_ES_API void        ESTerminate(void);
  TX_ES_API void        ESFreeMem(void* p);
  TX_ES_API long        hashFile(TaggedData* argv, long argc, TaggedData* result);   // (path, maxBytes) → sha1 hex string
  TX_ES_API long        fileSize(TaggedData* argv, long argc, TaggedData* result);   // (path) → double bytes
  TX_ES_API long        nowMicros(TaggedData* argv, long argc, TaggedData* result);  // monotonic µs as double
  TX_ES_API long        jsonQuote(TaggedData* argv, long argc, TaggedData* result);  // (string) → JSON-escaped string
  TX_ES_API long        version(TaggedData* argv, long argc, TaggedData* result);
}
```
`TaggedData` field layout and type tags (`kTypeUndefined=0, kTypeBool=2, kTypeDouble=3, kTypeString=4, kTypeInteger=123, kTypeUInteger=124`) follow the guide. `static_assert`s pin `sizeof(TaggedData)` per platform, and **the layout must be confirmed against the SDK header or a live test in phase 15 (risk R6)**. Strings returned are allocated with `malloc` and released through `ESFreeMem`. All functions catch everything and return `kESErrOK`/an error code. Output: Windows `TX_ExtendScriptLib.dll`; macOS `TX_ExtendScriptLib.framework` (ExtendScript loads `.framework` bundles on macOS). JSX loads it from `<extRoot>/bin/<plat>/`.

---

## 9. Helper application internals

### 9.1 CLI
```
TextherHelper serve  [--parent-pid N] [--data-dir P] [--resident] [--log-level debug|info|warn] [--port 0]
TextherHelper uri <texther://…>                       (Windows protocol handler)
TextherHelper mcp [--data-dir P] [--log-level warn]   (MCP stdio relay for Claude Code etc.; §9.5)
TextherHelper models list|download <id>|verify|import <id> <file>
TextherHelper transcribe <audio-file> [--model fast|precise] [--lang auto] [--json out.json] [--device auto|cpu|gpu]
TextherHelper silence <audio-file> [--json out.json]
TextherHelper track <video-file> --mode point|planar|stabilize --roi x,y,w,h [--start s --end s] [--json out.json] [--bench]
TextherHelper version
```
The offline CLI sub-commands reuse exactly the job code, which enables CI smoke tests and debugging without the panel. Exit codes: 0 ok, 1 error, 2 usage, 3 already running, 4 daemon unreachable, 130 cancelled.

### 9.2 Server
* `tx::net::HttpServer`: one acceptor thread plus a thread per connection (maximum 32 concurrent; a 33rd gets `503`). HTTP/1.1 keep-alive. Request bodies use `Content-Length` only (`411` otherwise). Header limit 16 KiB, body limit 8 MiB, 30 s idle timeout.
* `Router`: `(method, pattern)` with `{param}` segments → `Handler(Request&) → Response`. JSON helpers are provided.
* `WebSocket` (RFC 6455): handshake key → SHA-1 → base64. Text frames, ping/pong (server ping every 20 s, close after 2 missed pongs), close handshake. Client frames must be masked (protocol error 1002 otherwise). Max message 1 MiB with continuation reassembly. Outgoing frames are queued per connection (bounded at 1,000 messages; on overflow the client is dropped with 1008).
* `EventHub` broadcasts `HelperEvent`s to all authenticated WS clients and coalesces `job.progress` per job at 10 Hz.
* `session.json` is written after a successful `bind` and deleted on clean shutdown.

### 9.3 Jobs
`Job { id, kind, queue (heavy|light), state, progress, stage, CancelToken, std::function<Result<json>(JobContext&)> run }`. `JobRegistry` hands out ids `j_<12 hex>`. Results are kept in an LRU (16 entries, 10 min TTL). Each job runs inside `try/catch` → `job.failed { code: INTERNAL }`. Logs use `tx::log` with the job id prefix and never log transcript text unless `--log-level debug` **and** `TEXTHER_LOG_CONTENT=1`.

### 9.4 Logging
Rotating file `logsDir/helper-YYYYMMDD.log`, 7-day retention, lines `ISO8601 LEVEL [thread] message`. stdout is only for `TEXTHER_READY` (`serve`). In `mcp` mode, stdout is reserved for JSON-RPC and all logs go to stderr plus `logsDir/mcp-YYYYMMDD.log`.

### 9.5 MCP stdio relay (`TextherHelper mcp`)
A protocol adapter only. All tool logic is in TypeScript (MCP_INTEGRATION §2).
* **Framing** (`stdio.cpp`): binary-mode stdin/stdout (`_setmode(_O_BINARY)` on Windows), read UTF-8 lines up to 8 MiB (longer lines → JSON-RPC parse error, line discarded), write one JSON object per line and flush. Reads run on a reader thread and requests are processed concurrently (max 8 in flight). Responses may be out of order, as JSON-RPC allows.
* **JSON-RPC** (`jsonrpc.cpp`): request/notification/response/error validation (`-32700`, `-32600`, `-32601`, `-32602`, `-32603`) on top of `tx::json`.
* **Lifecycle** (`relay.cpp`):
  * `initialize` negotiates the version (`versions.hpp`), returns capabilities and `instructions`, and records `clientInfo`.
  * `tools/list` · `resources/*` · `prompts/*` come from `GET /v1/mcp/registry`, or from the static manifest `<exeDir>/../../mcp/tools.json` (Windows layout `bin/win-x64/` → `mcp/`; macOS resolves from the `.app` bundle up to the extension root) when the daemon is unreachable or has no registry.
  * `tools/call` → `POST /v1/mcp/call` with a new `callId` and `waitTimeoutSec` from the arguments. Meanwhile a WS subscription to `/v1/events` forwards `mcp.progress` for that `callId` as `notifications/progress` (only when the request had `_meta.progressToken`).
  * `notifications/cancelled` → `POST /v1/mcp/cancel`. `mcp.registryChanged` → `notifications/tools/list_changed`.
  * EOF on stdin → cancel in-flight calls and exit 0.
* **Daemon discovery:** reads `session.json` on every call, so the relay survives Premiere/helper restarts, and verifies the file is owner-only. If the daemon is unreachable, tool calls return an `isError` result with code `TEXTHER_NOT_RUNNING` and a hint. It never spawns the daemon itself.
* **Daemon broker** (`routes_mcp.cpp`): a map `callId → pending call` with a condition variable. `POST /v1/mcp/call` emits `mcp.request` to the registered background WS client (the one that last `PUT` the registry) and waits for `/v1/mcp/response`, or for timeout/cancel. Progress events are routed only to the WS connection of the relay that owns the `callId` (relays identify themselves by connecting to `/v1/events?role=mcp-relay&callScope=<relayId>`, authenticated as usual).

---

## 10. Native tests (`native/tests`, CTest)

| Test executable | Covers | Data |
|---|---|---|
| `tx_test_json` | parse/serialise, escapes, surrogate pairs, depth limit, number edge cases, invalid inputs (JSONTestSuite subset embedded) | inline |
| `tx_test_http` | request parser (pipelining, limits, malformed), router params, auth (token, Host, Origin rules) | inline |
| `tx_test_ws` | handshake accept-key vector (RFC sample), frame encode/decode, masking, fragmentation, close codes | inline |
| `tx_test_crypto` | SHA-1/SHA-256 NIST vectors, base64 RFC 4648 vectors | inline |
| `tx_test_accelerator` | grammar parity with TS | `tests/fixtures/accelerators.json` (repo root, shared) |
| `tx_test_silence` | synthetic tone/noise/silence patterns → exact ranges ±10 ms; auto threshold; hysteresis; breath features | generated |
| `tx_test_edl` | mixdown offsets, gain, resample length, limiter | generated WAV via `ma_encoder` |
| `tx_test_words` | word assembly from synthetic token streams (spaces, CJK, punctuation, DTW timing, UTF-8 splits incl. Polish „źdźbło żółwia” split mid-codepoint) | inline |
| `tx_test_vision` | Shi-Tomasi on synthetic corners; LK recovers known sub-pixel shifts (< 0.05 px); RANSAC homography under 30% outliers (< 0.3 px reprojection); similarity; full tracker on a synthetic textured sequence with known homography per frame | generated |
| `tx_test_synth` | `.txsynth` parsing + sample generation (if the importer core is built) | inline |
| `tx_test_mcp` | JSON-RPC framing (partial lines, CRLF tolerance, 8 MiB limit, UTF-8 incl. Polish diacritics), version negotiation, out-of-order responses, cancel mapping, broker timeout/cancel | inline + fake daemon |
| `tx_test_stt_smoke` (label `models`) | end-to-end transcribe of whisper.cpp's `samples/jfk.wav` with `ggml-tiny.en.bin`; asserts "ask not what your country" present and word timestamps monotonic | needs `TEXTHER_TEST_MODELS_DIR`; skipped (exit 77, `SKIP_RETURN_CODE`) otherwise |

---

## 11. Model management script (`scripts/models.py`)

Python 3.12, **standard library only** (`urllib.request`, `hashlib`, `json`, `argparse`, `pathlib`).
```
python scripts/models.py list                       # table: id, file, size, present, verified
python scripts/models.py download <id>|all [--dir D] [--include-dev]
python scripts/models.py verify [--dir D]           # exit 1 on mismatch
python scripts/models.py record-hashes [--dir D]    # maintainer: writes sha256 + sizeBytes into models/manifest.json
python scripts/models.py path                       # prints the default models dir for this OS
```
* Default dir = the platform `modelsDir` (ARCHITECTURE §6). Downloads resume (`Range`), write `.part`, verify, and rename. They print progress to stderr and refuse non-HTTPS URLs.
* `models/manifest.json`:
```json
{ "version": 1,
  "models": [
    { "id": "whisper-large-v3-turbo-q5_0", "file": "ggml-large-v3-turbo-q5_0.bin",
      "url": "https://huggingface.co/ggerganov/whisper.cpp/resolve/<pinned-revision>/ggml-large-v3-turbo-q5_0.bin",
      "sha256": "", "sizeBytes": 0, "license": "MIT", "ship": true, "role": "fast" },
    { "id": "whisper-large-v3-q5_0", "file": "ggml-large-v3-q5_0.bin",
      "url": "https://huggingface.co/ggerganov/whisper.cpp/resolve/<pinned-revision>/ggml-large-v3-q5_0.bin",
      "sha256": "", "sizeBytes": 0, "license": "MIT", "ship": true, "role": "precise" },
    { "id": "silero-vad-v5.1.2", "file": "ggml-silero-v5.1.2.bin",
      "url": "https://huggingface.co/ggml-org/whisper-vad/resolve/<pinned-revision>/ggml-silero-v5.1.2.bin",
      "sha256": "", "sizeBytes": 0, "license": "MIT", "ship": true, "role": "vad" },
    { "id": "whisper-tiny-en-dev", "file": "ggml-tiny.en.bin",
      "url": "https://huggingface.co/ggerganov/whisper.cpp/resolve/<pinned-revision>/ggml-tiny.en.bin",
      "sha256": "", "sizeBytes": 0, "license": "MIT", "ship": false, "role": "dev" } ] }
```
`<pinned-revision>` is a specific Hugging Face commit hash (not `main`), chosen by the implementer and recorded together with the hashes. The installer can optionally bundle the Fast model and VAD ("Full" installer flavour), or download on first use ("Web" flavour; the default since it keeps the installer small).

---

## 12. Local verification on the dev machine (no MSVC / CMake / Premiere)

What has been verified to work on the reference dev box (Windows 11, `clang` 23 with an MSVC target but **no** MSVC STL headers, Python 3.12):
```
python -m venv .venv-native && .venv-native\Scripts\pip install ziglang cmake ninja
.venv-native\Scripts\python -m ziglang c++ -std=c++20 -target x86_64-windows-gnu -c file.cpp -o NUL
```
Zig bundles clang, libc++ and mingw-w64 headers (`windows.h`, `winhttp.h`, `bcrypt.h` and `<format>` compile). So:
* `scripts/check-native.py` (Python stdlib) compiles **every** `native/**/*.cpp` that is not under `*/mac/*` or `premiere/*` (unless `--with-sdk`) with `zig c++ -std=c++20 -target x86_64-windows-gnu -Wall -Wextra -c` (exceptions and RTTI on, same as the real builds) into a temp dir, with include paths from a small JSON map (`native/check-includes.json`). It reports failures. **`-fsyntax-only` must not be used with zig 0.17 on Windows** (it fails with a cache-rename error); compile to an object instead. Third-party headers come from the FetchContent cache if present, or `scripts/check-native.py --fetch` downloads the pinned whisper.cpp / miniaudio tarballs (verifying SHA256) into `native/.deps/` (gitignored).
* The preset `win-zig-local` (toolchain file `cmake/toolchains/zig-x86_64-windows-gnu.cmake`, `CMAKE_C_COMPILER="python;-m;ziglang;cc"` via wrapper scripts `scripts/zig-cc.cmd` / `zig-cxx.cmd`) attempts a **full CPU-only build** (`TEXTHER_GPU=NONE`, `TEXTHER_GGML_CPU_VARIANTS=OFF`) and runs CTest locally. This is best effort. MinGW Media Foundation headers are less complete, so `mf_decoder.cpp` uses only APIs present in mingw-w64 (`mfapi.h`, `mfidl.h`, `mfreadwrite.h`), and a configure check `TX_HAVE_MF` disables MF decoding in the zig build if they are missing. **MSVC on the GitHub `windows-2022` runner is authoritative.**
* macOS `.mm` files cannot be checked locally. CI (`macos-14` arm64 runner, cross-compiling x86_64 too) is authoritative.

---

## 13. OSS licence compliance (`THIRD_PARTY_LICENSES.md` specification)

Texther itself is **MIT**-licensed (`LICENSE`, copyright "Texther contributors"). MIT was chosen over GPL so users can legally combine the optional plug-ins with Adobe's proprietary SDK.

`THIRD_PARTY_LICENSES.md` (repo root, also copied into the CEP bundle and shown in Settings ▸ About) MUST contain, for each component, the name, version or commit, upstream URL, SPDX id, where it is used, and the **full licence text**:

| Component | SPDX | Used in | Notes |
|---|---|---|---|
| whisper.cpp | MIT | helper | includes ggml |
| ggml (incl. Vulkan/Metal shaders) | MIT | helper | |
| OpenAI Whisper model weights (large-v3, large-v3-turbo) | MIT | downloaded models | converted to GGML by whisper.cpp project |
| Silero VAD v5.1.2 weights | MIT | downloaded model | GGML conversion from ggml-org |
| miniaudio | Unlicense OR MIT-0 | helper | pick MIT-0 in notice |
| json2.js (Douglas Crockford) | Public domain | jsx bundle | |
| CSInterface.js (Adobe CEP Resources) | as stated in file header | CEP bundle | vendored unmodified with header kept; the implementer copies the exact licence text from the pinned CEP-Resources release |
| @tanstack/virtual-core | MIT | panel | |
| JSZip | MIT (dual MIT/GPL-3.0; MIT elected) | panel | |
| pako | MIT AND Zlib | panel | |
| Lucide icons (only if any path is adapted) | ISC | panel icons | otherwise omit |
| LDNOOBW word lists | CC-BY-4.0 | `assets/profanity/*` | attribution line per file |
| Inno Setup | (build tool only) | installer build | not redistributed code → mention only |

`scripts/gen-third-party.mjs` regenerates the npm part from `package-lock.json` (production dependencies only) plus the static entries in `scripts/third-party-static.json`. CI fails if the generated file differs from the committed one. The Adobe Premiere Pro SDK is **not** redistributed, and binaries built from it are distributed according to the SDK licence terms, which the release maintainer must review (PLAN checklist item).
