# Texther — Build, Packaging & Installation

> Normative for scripts, presets, CI and installers. The architecture is in [`ARCHITECTURE.md`](ARCHITECTURE.md); native internals are in [`NATIVE_STACK.md`](NATIVE_STACK.md).

---

## 1. Toolchain matrix

| Part | Required | Verified locally on the dev box | Authoritative |
|---|---|---|---|
| CEP panel (TS + Vite), core, mocks, tests | Node ≥ 20 LTS (dev box: 26.x), npm ≥ 10 | ✅ fully | GitHub `ubuntu-latest` + `windows-2022` |
| ExtendScript bundle | Node (build + acorn ES3 check + vm tests) | ✅ fully | same |
| Python scripts (models, profanity lists, native check) | Python 3.12, stdlib only (+ `ziglang cmake ninja` in a venv for native checks) | ✅ | same |
| Native (Windows) | VS 2022 Build Tools (MSVC v143, Windows SDK 10.0.22621+), CMake ≥ 3.28, Ninja, **Vulkan SDK ≥ 1.3.275** (glslc) for the GPU build | ⚠️ partial: zig/clang compile checks plus a best-effort CPU-only build (NATIVE_STACK §12) | `windows-2022` |
| Native (macOS) | Xcode ≥ 15 (Apple Clang, Metal), CMake ≥ 3.28, Ninja, macOS SDK ≥ 14; deployment target **12.0** | ❌ (no Mac) | `macos-14`/`macos-15` (arm64) |
| Premiere SDK targets | Adobe Premiere Pro C++ SDK (user-supplied, `PREMIERE_SDK_ROOT`) | ❌ | maintainer machine / private CI secret |
| Installers | Inno Setup 6.2+ (Windows), `pkgbuild`/`productbuild`/`hdiutil` (macOS) | ❌ (`.iss` linted only) | release workflow |

Targets: **Premiere Pro 25.0+** (CEP 12, `CSXS.12`), Windows 10 22H2+/11 x64, macOS 12+ (arm64 and x86_64).

---

## 2. Repository bootstrap

```bash
git clone <repo> texther && cd texther
npm ci                      # installs dev deps; postinstall does nothing network-related
npm run build               # dist/cep  (panel + searchbar + animator + background + jsx + manifest)
npm test                    # Vitest: core, bridge, panel (happy-dom), jsx-in-vm, protocol
npm run dev                 # browser demo at http://localhost:5173/demo/  (mock Premiere + mock helper)
```

### 2.1 `package.json` scripts (normative names)
| Script | Command (summary) | Purpose |
|---|---|---|
| `dev` | `vite --open /demo/` | Browser demo with the Mock Bridge |
| `build` | `npm run build:jsx && npm run build:panel && npm run mcp:manifest && node scripts/assemble-cep.mjs` | Full CEP folder in `dist/cep/` |
| `build:panel` | `node scripts/assemble-cep.mjs --clean-assets && vite build` (multi-page: panel, searchbar, animator, background) | cleans stale hashed JS/CSS → `dist/cep/{panel,searchbar,animator,background}/` |
| `build:jsx` | `node scripts/build-jsx.mjs` | → `dist/cep/jsx/texther.jsx` |
| `build:demo` | `vite build --mode demo` | Static demo in `dist/demo/` (self-contained, opens from `file://` or any static host) |
| `typecheck` | `tsc -p tsconfig.json --noEmit` | strict TS |
| `lint` | `eslint . && node scripts/check-es3.mjs && node scripts/check-css-tokens.mjs && node scripts/check-boundaries.mjs && node scripts/check-i18n.mjs` | all static checks |
| `test` | `vitest run` | all JS tests |
| `test:watch` | `vitest` | |
| `test:coverage` | `vitest run --coverage` | thresholds in `vitest.config.ts` (PLAN §4) |
| `test:protocol` | `vitest run tests/protocol` | runs `scripts/mock-helper-server.mjs` and exercises the real `HelperClient` |
| `check:native` | `python scripts/check-native.py` | zig-based C++ compile check (NATIVE_STACK §12) |
| `native:local` | `python scripts/native-local.py` | best-effort zig CPU-only CMake build + CTest |
| `models` | `python scripts/models.py` | model manager (NATIVE_STACK §11) |
| `profanity:fetch` | `python scripts/fetch-profanity-lists.py` | refresh `assets/profanity/` (pinned, hashed) |
| `dev:link` | `node scripts/dev-link-cep.mjs` | junction/symlink `dist/cep` → user CEP extensions folder |
| `dev:unlink` | `node scripts/dev-link-cep.mjs --remove` | |
| `debug:enable` | `node scripts/player-debug-mode.mjs on` | sets `PlayerDebugMode=1` for CSXS.11 and CSXS.12 |
| `package:cep` | `node scripts/package-cep.mjs` | production ZIP `dist/com.texther.premiere-<ver>.zip` (excludes `.debug`) + optional `ZXPSignCmd`-signed `dist/release/texther-<ver>.zxp` |
| `third-party` | `node scripts/gen-third-party.mjs` | regenerate `THIRD_PARTY_LICENSES.md` |
| `version:sync` | `node scripts/sync-version.mjs` | propagate `package.json` version (manifest, CMake, Inno, jsx banner) |
| `mcp:manifest` | `node scripts/gen-mcp-manifest.mjs` | `src/core/mcp/tools.ts` → `dist/cep/mcp/tools.json` (also run by `build`) |
| `mcp:dev` | `node scripts/texther-mcp-dev.mjs` | Node stdio MCP relay for local testing against the mock helper server / demo (MCP_INTEGRATION §8.1) |
| `i18n:check` | `node scripts/check-i18n.mjs` | en ⇄ pl key/placeholder parity + ICU syntax (also part of `lint`) |

### 2.2 Dependencies (exact versions pinned in `package-lock.json`)
* **Runtime (bundled):** `@tanstack/virtual-core`, `jszip`, `pako`. No UI framework. `CSInterface.js` is vendored into `cep/lib/` from Adobe CEP-Resources (pinned CEP 12 tag, unmodified).
* **Dev:** `typescript` (≥ 5.6, `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`), `vite` (≥ 6), `esbuild`, `vitest` (≥ 3) + `@vitest/coverage-v8`, `happy-dom`, `eslint` (flat config) + `typescript-eslint`, `prettier`, `acorn` (ES3 parse).
* Adding any other runtime dependency requires a PLAN amendment and a THIRD_PARTY entry.

### 2.3 Vite configuration essentials (`vite.config.ts`)
* `base: './'` (CEP loads from `file://`).
* `build.target: ['es2020', 'chrome88']`. CEP 12 ships a newer Chromium, so `chrome88` keeps a safety margin for CEP 11 hosts.
* `build.rollupOptions.input`: `src/panel/index.html`, `src/searchbar/index.html`, `src/animator/index.html`, `src/background/index.html` (and `src/demo/index.html` only in `--mode demo` / dev).
* `build.modulePreload: false` and `build.cssCodeSplit: true`. Assets are inlined below 4 KB. No `eval`/`new Function` in production bundles **except** the mock JSX VM (excluded from CEP builds through the `import.meta.env.MODE` guard and tree-shaking; verified by a test that greps `dist/cep` for `new Function`).
* Node built-ins are **never** imported statically. CEP code uses `window.cep_node.require('fs' | 'path' | 'os' | 'child_process' | 'http' | 'crypto')` inside `src/bridge/cep/**` and `src/bridge/node/**` only.
* `?raw` import of `dist/cep/jsx/texther.jsx` is used only by the demo/mock entry (the build order runs `build:jsx` first).

### 2.4 `scripts/assemble-cep.mjs` output (`dist/cep/` = the extension root)
```
dist/cep/
  CSXS/manifest.xml          (from cep/CSXS/manifest.xml.tmpl with version injected)
  .debug                     (dev builds only; excluded by package:cep, Texther.iss, and build-pkg.sh)
  lib/CSInterface.js
  icons/*.png
  panel/ searchbar/ animator/ background/   (Vite output; stale hashed assets/*.{js,css} cleaned before vite build)
  jsx/texther.jsx
  mcp/tools.json             static MCP manifest (read by `TextherHelper mcp` when Premiere is closed)
  assets/ (library catalog, mogrt/, profanity/, animations previews, presets)
  bin/win-x64/…  bin/macos/…   (synced from dist/native/bin with stale file pruning; absent → panel shows "Helper not installed")
  THIRD_PARTY_LICENSES.md  LICENSE
```

---

## 3. CEP manifest & debugging

### 3.1 `cep/CSXS/manifest.xml.tmpl` (normative content)
ExtendScript (`./jsx/texther.jsx`) is **intentionally omitted** from `<ScriptPath>` and loaded lazily via `$.evalFile` by `CepHost` at runtime. This prevents CEP startup failures across multi-window extensions and enables live hot-reload via Settings ▸ Diagnostics ▸ "Reload ExtendScript" without restarting Premiere Pro.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<ExtensionManifest Version="12.0" ExtensionBundleId="com.texther.premiere" ExtensionBundleVersion="${VERSION}" ExtensionBundleName="Texther">
  <ExtensionList>
    <Extension Id="com.texther.premiere.panel" Version="${VERSION}"/>
    <Extension Id="com.texther.premiere.searchbar" Version="${VERSION}"/>
    <Extension Id="com.texther.premiere.animator" Version="${VERSION}"/>
    <Extension Id="com.texther.premiere.background" Version="${VERSION}"/>
  </ExtensionList>
  <ExecutionEnvironment>
    <HostList><Host Name="PPRO" Version="[25.0,99.9]"/></HostList>
    <LocaleList><Locale Code="All"/></LocaleList>
    <RequiredRuntimeList><RequiredRuntime Name="CSXS" Version="12.0"/></RequiredRuntimeList>
  </ExecutionEnvironment>
  <DispatchInfoList>
    <Extension Id="com.texther.premiere.panel">
      <DispatchInfo>
        <Resources>
          <MainPath>./panel/index.html</MainPath>
          <CEFCommandLine><Parameter>--enable-nodejs</Parameter><Parameter>--allow-file-access-from-files</Parameter><Parameter>--allow-file-access</Parameter></CEFCommandLine>
        </Resources>
        <Lifecycle><AutoVisible>true</AutoVisible></Lifecycle>
        <UI><Type>Panel</Type><Menu>Texther</Menu>
          <Geometry><Size><Width>420</Width><Height>640</Height></Size><MinSize><Width>300</Width><Height>240</Height></MinSize><MaxSize><Width>3000</Width><Height>3000</Height></MaxSize></Geometry>
          <Icons><Icon Type="Normal">./icons/icon-normal.png</Icon><Icon Type="RollOver">./icons/icon-rollover.png</Icon><Icon Type="DarkNormal">./icons/icon-dark.png</Icon><Icon Type="DarkRollOver">./icons/icon-dark-rollover.png</Icon></Icons>
        </UI>
      </DispatchInfo>
    </Extension>
    <Extension Id="com.texther.premiere.searchbar">
      <DispatchInfo>
        <Resources><MainPath>./searchbar/index.html</MainPath>
          <CEFCommandLine><Parameter>--enable-nodejs</Parameter><Parameter>--allow-file-access-from-files</Parameter><Parameter>--allow-file-access</Parameter></CEFCommandLine></Resources>
        <Lifecycle><AutoVisible>true</AutoVisible></Lifecycle>
        <UI><Type>Modeless</Type><Menu>Texther Search</Menu><Geometry><Size><Width>560</Width><Height>420</Height></Size></Geometry></UI>
      </DispatchInfo>
    </Extension>
    <Extension Id="com.texther.premiere.animator">
      <DispatchInfo>
        <Resources><MainPath>./animator/index.html</MainPath>
          <CEFCommandLine><Parameter>--enable-nodejs</Parameter><Parameter>--allow-file-access-from-files</Parameter><Parameter>--allow-file-access</Parameter></CEFCommandLine></Resources>
        <Lifecycle><AutoVisible>true</AutoVisible></Lifecycle>
        <UI><Type>Modeless</Type><Menu>Texther Animator</Menu><Geometry><Size><Width>420</Width><Height>560</Height></Size><MinSize><Width>340</Width><Height>420</Height></MinSize></Geometry></UI>
      </DispatchInfo>
    </Extension>
    <Extension Id="com.texther.premiere.background">
      <DispatchInfo>
        <Resources><MainPath>./background/index.html</MainPath>
          <CEFCommandLine><Parameter>--enable-nodejs</Parameter><Parameter>--allow-file-access-from-files</Parameter><Parameter>--allow-file-access</Parameter></CEFCommandLine></Resources>
        <Lifecycle><AutoVisible>false</AutoVisible>
          <StartOn><Event>applicationActivate</Event></StartOn></Lifecycle>
        <UI><Type>Custom</Type><Geometry><Size><Width>1</Width><Height>1</Height></Size></Geometry></UI>
      </DispatchInfo>
    </Extension>
  </DispatchInfoList>
</ExtensionManifest>
```
`Modeless` windows get a host title bar. FEATURES and UI_DESIGN treat the SearchBar as a minimal-chrome window; the panel content draws no extra frame when the host provides one (detected by `window.outerHeight − innerHeight > 0`).

### 3.2 Debug ports (`cep/.debug`, dev only)
```xml
<?xml version="1.0" encoding="UTF-8"?>
<ExtensionList>
  <Extension Id="com.texther.premiere.panel"><HostList><Host Name="PPRO" Port="8088"/></HostList></Extension>
  <Extension Id="com.texther.premiere.searchbar"><HostList><Host Name="PPRO" Port="8089"/></HostList></Extension>
  <Extension Id="com.texther.premiere.animator"><HostList><Host Name="PPRO" Port="8090"/></HostList></Extension>
  <Extension Id="com.texther.premiere.background"><HostList><Host Name="PPRO" Port="8091"/></HostList></Extension>
</ExtensionList>
```
Open `http://localhost:8088` in Chrome to get DevTools for the panel.

### 3.3 PlayerDebugMode (needed for unsigned dev builds)
* **Windows:** `reg add "HKCU\Software\Adobe\CSXS.12" /v PlayerDebugMode /t REG_SZ /d 1 /f` (also `CSXS.11`).
* **macOS:** `defaults write com.adobe.CSXS.12 PlayerDebugMode 1` (also `.11`), then `killall cfprefsd` or log out/in.
* `npm run debug:enable` does both for the current OS. `npm run debug:enable -- off` reverts.

### 3.4 Dev install (symlink)
`npm run dev:link` creates:
* Windows: a junction `%APPDATA%\Adobe\CEP\extensions\com.texther.premiere` → `<repo>\dist\cep` (`mklink /J`, no admin).
* macOS: a symlink `~/Library/Application Support/Adobe/CEP/extensions/com.texther.premiere` → `<repo>/dist/cep`.

Then restart Premiere and open Window ▸ Extensions ▸ Texther. The JSX can be reloaded without a restart from Settings ▸ Diagnostics ▸ "Reload ExtendScript" (`$.evalFile`).

---

## 4. Native build

### 4.1 `native/CMakePresets.json` presets (normative names)
| Preset | Generator | Key cache vars |
|---|---|---|
| `win-msvc` | Ninja Multi-Config | `CMAKE_C_COMPILER=cl`, `CMAKE_CXX_COMPILER=cl`, `TEXTHER_GPU=VULKAN`, `CMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded$<$<CONFIG:Debug>:Debug>` (static CRT for all Texther, ggml and whisper targets: no VC++ redistributable needed) |
| `win-clangcl` | Ninja Multi-Config | `CMAKE_C_COMPILER=clang-cl`, `CMAKE_CXX_COMPILER=clang-cl` (faster ggml CPU kernels), otherwise as above |
| `win-zig-local` | Ninja | toolchain `cmake/toolchains/zig-x86_64-windows-gnu.cmake`, `TEXTHER_GPU=NONE`, `TEXTHER_GGML_CPU_VARIANTS=OFF` (dev-box verification only, never shipped) |
| `mac-arm64` | Ninja Multi-Config | `CMAKE_OSX_ARCHITECTURES=arm64`, `CMAKE_OSX_DEPLOYMENT_TARGET=12.0`, `TEXTHER_GPU=METAL` |
| `mac-x64` | Ninja Multi-Config | `CMAKE_OSX_ARCHITECTURES=x86_64`, same deployment target, `TEXTHER_GPU=METAL` |
| `portable-asan` | Ninja | `TEXTHER_PORTABLE_ONLY=ON`, `TEXTHER_SANITIZE=address;undefined` (Linux/macOS CI: portable libs + tests only) |
| `ci-*` | inherit above + `TEXTHER_WERROR=ON` | |

`TEXTHER_PORTABLE_ONLY` (default OFF) builds only `tx_base`, `tx_net`, `tx_audio` (miniaudio path), `tx_vision`, `tx_stt` core (word assembler, chunker) and their tests, without `tx_platform`, MF/AVF or the helper. It exists for sanitizer runs on Linux.

### 4.2 Windows (MSVC + Vulkan)
```bat
:: "x64 Native Tools Command Prompt for VS 2022", Vulkan SDK installed (VULKAN_SDK env set)
cd native
cmake --preset win-msvc
cmake --build --preset win-msvc --config Release
ctest --preset win-msvc -C Release --no-tests=error -LE models
cmake --install build/win-msvc --config Release --component runtime --prefix ../dist/native
```
CPU-only build without the Vulkan SDK: `cmake --preset win-msvc -DTEXTHER_GPU=NONE`. With Premiere SDK plug-ins: append `-DTEXTHER_BUILD_PREMIERE_SDK_PLUGINS=ON -DPREMIERE_SDK_ROOT=C:/SDKs/Premiere_Pro_25_SDK`.

### 4.3 macOS (Universal arm64 + x86_64, Metal)
```bash
cd native
cmake --preset mac-arm64 && cmake --build --preset mac-arm64 --config Release && ctest --preset mac-arm64 -C Release -LE models
cmake --preset mac-x64   && cmake --build --preset mac-x64   --config Release
../scripts/mac-universal.sh build/mac-arm64 build/mac-x64 ../dist/native     # lipo -create every Mach-O (exe, dylibs, frameworks, plug-in bundles)
```
Separate per-arch builds avoid ggml's per-arch CPU flag pitfalls with multi-arch `CMAKE_OSX_ARCHITECTURES`. `mac-universal.sh` verifies the result with `lipo -archs` (must print `x86_64 arm64`) and `vtool -show-build` (minos 12.0).

### 4.4 Local dev box (no MSVC/CMake)
```bat
python -m venv .venv-native
.venv-native\Scripts\pip install ziglang cmake ninja
npm run check:native          :: compile-checks every portable + Windows .cpp with zig c++ (C++20)
npm run native:local          :: best-effort CPU-only CMake build + CTest (preset win-zig-local)
```
`.venv-native/` and `native/.deps/` are gitignored.

### 4.5 Signing (optional; never blocks a build)
* **Windows:** if `WINDOWS_SIGN_PFX`/`WINDOWS_SIGN_PASSWORD` secrets exist, `signtool sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256` on `TextherHelper.exe`, the DLLs, `.prm` files and the installer. Unsigned builds work but trigger SmartScreen, which the README documents.
* **macOS:** with `MACOS_DEVELOPER_ID_APP` + keychain secrets, sign with `codesign --force --options runtime --timestamp --entitlements native/helper/resources/mac/entitlements.plist --sign "$IDENTITY"` inside-out (dylibs → frameworks → app → plug-in bundles). Then notarize with `xcrun notarytool submit --wait` and `xcrun stapler staple`. Without secrets, ad-hoc sign (`codesign -s -`; required for arm64 execution). Users then approve via System Settings ▸ Privacy & Security. Entitlements are minimal: no App Sandbox (arbitrary user media paths must be readable) and no JIT.
* **CEP (ZXP):** `ZXPSignCmd` (Adobe CEP-Resources, downloaded in CI with a pinned version and hash) signs `dist/cep` with a certificate from secrets `ZXP_CERT_P12`/`ZXP_CERT_PASSWORD`. A self-signed certificate is acceptable to CEP, and `-tsa` timestamping is used. **Signed extensions load without PlayerDebugMode.** The installers deploy the signed folder (the extracted ZXP, including `META-INF/signatures.xml`), unmodified.

---

## 5. Installers

### 5.1 Windows — Inno Setup (`installer/win/Texther.iss`)
Inno Setup is chosen over NSIS for its Pascal scripting of per-user/all-users modes, built-in code signing hooks and clean upgrade handling. NSIS is not used.
* **Output:** `dist/installers/Texther-Setup-<ver>-win-x64.exe` (LZMA2 `SolidCompression`; excludes `.debug` from `[Files]`).
* **Install mode:** `PrivilegesRequired=lowest` with `PrivilegesRequiredOverridesAllowed=dialog` and `DefaultDirName={code:GetInstallDir}`:
  * Per-user (default, no admin): `{userappdata}\Adobe\CEP\extensions\com.texther.premiere`.
  * All users (elevated): `{commoncf32}\Adobe\CEP\extensions\com.texther.premiere`.
* **Pre-install & pre-uninstall:** detects running `Adobe Premiere Pro.exe` and prompts to close it. `StopTextherHelper()` sends a best-effort `POST /v1/shutdown` using `%APPDATA%\Texther\run\session.json` and falls back to `taskkill /F /IM TextherHelper.exe` so locked DLLs/executables never fail upgrades or uninstalls.
* **Registry:** sets `HKCU\Software\Adobe\CSXS.{11,12}\PlayerDebugMode=1` (without `uninsdeletevalue`) and registers `texther://` under `HKCU\Software\Classes\texther` invoking `"{app}\bin\win-x64\TextherHelper.exe" uri "%1"` (removed on uninstall).
* **Upgrade:** same `AppId` GUID `{{8E9A3F1A-6B2C-4E7D-9B41-3C7D5A1F9E21}` with `[InstallDelete]` on `{app}\*` so stale hashed JS/CSS chunks and obsolete binaries are purged before installing new files.
* **Uninstall:** removes the extension folder and protocol keys, then prompts to optionally remove settings/macros/caption sets in `%APPDATA%\Texther` and downloaded speech models/cache/logs in `%LOCALAPPDATA%\Texther` (default **No**).
* CI compiles the script with `iscc installer\win\Texther.iss` (optionally passing `/DMyAppVersion=<ver>`).

### 5.2 macOS — `.dmg` containing a `.pkg` (`installer/mac/build-pkg.sh`)
* `installer/mac/build-pkg.sh` stages `dist/cep` into `/Library/Application Support/Adobe/CEP/extensions/com.texther.premiere/`, strips `.debug` (`rm -f "$EXT_DST/.debug"`), and code-signs `TextherHelper.app` and nested dylibs inside-out (using `MACOS_DEVELOPER_ID_APP` when set, or ad-hoc `codesign --force --sign -` fallback so Apple Silicon arm64 never SIGKILLs unsigned binaries).
* `preinstall`: blocks if Adobe Premiere Pro is running, attempts graceful `POST /v1/shutdown` via the active console user's `session.json`, and runs `pkill -x TextherHelper` as fallback.
* `postinstall`: writes `PlayerDebugMode=1` for `com.adobe.CSXS.{11,12}` to the active console user's domain (not root), registers `TextherHelper.app` with LaunchServices (`lsregister -f`) for `texther://` deep links, and runs `chmod -R go-w`.
* `hdiutil create -volname "Texther <ver>"` produces `dist/installers/Texther-<ver>-macos-universal.dmg` containing `Texther-<ver>-macos-universal.pkg` and `Uninstall Texther.command` (stops `TextherHelper`, removes the extension folder, and prompts before removing `~/Library/Application Support/Texther` and `~/Library/Caches/Texther`).

### 5.3 macOS Accessibility setup (first-run guide)
* Accessibility is needed **only** for the keystroke tier of SearchBar commands and macro `keystroke` steps (FEATURES §7.2). Everything else, including global hotkeys (Carbon) and Paste Image, works without it.
* Settings ▸ Shortcuts shows a "Permissions" card. `GET /v1/permissions` returns `denied`, so the card offers **"Grant Accessibility…"**. That calls `POST /v1/permissions/accessibility/prompt` (system prompt) and opens `x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility`. The card polls every 2 s until `granted`.
* The permission is bound to the helper's code signature. Ad-hoc-signed builds lose it after each update, so the README recommends Developer-ID-signed releases. The guide explains how to remove and re-add `TextherHelper` in the list if it stops working.

### 5.4 Manual / ZXP install (power users)
`dist/release/texther-<ver>.zxp` can be installed with the community `ExManCmd` / UPIA (`UnifiedPluginInstallerAgent --install texther.zxp` on CC 2025+). This installs only the CEP part, with the helper inside `bin/`. The `texther://` scheme is then registered at first run via `POST /v1/uri/register` (Windows), or by the first launch of the `.app` (macOS LaunchServices).

---

## 5.5 Connecting Claude Code (MCP)
After installing, enable Settings ▸ AI & MCP ▸ "Allow MCP clients" in Texther, then run the command shown there:
```bash
claude mcp add --scope user texther -- "<absolute path to TextherHelper>" mcp
```
Paths: Windows per-user `%APPDATA%\Adobe\CEP\extensions\com.texther.premiere\bin\win-x64\TextherHelper.exe` (all-users: `%CommonProgramFiles(x86)%\Adobe\CEP\extensions\…`); macOS `/Library/Application Support/Adobe/CEP/extensions/com.texther.premiere/bin/macos/TextherHelper.app/Contents/MacOS/TextherHelper`. Installers do **not** modify any AI client's configuration (explicit user action only). Developers without native builds use `claude mcp add texther-dev -- node <repo>/scripts/texther-mcp-dev.mjs --data-dir <dir>` with the demo (MCP_INTEGRATION §8.1).

---

## 6. Models at install & first run
* Default (web flavour): the Transcribe and Censor tools show "Download Fast model (≈ 0.55 GB)". The helper downloads it (NATIVE_STACK §4.5) with progress in the Busy Indicator. "Import file…" accepts a manually downloaded `.bin`, so offline machines work.
* Full flavour: installers may run elevated (all-users mode), so they never write into a per-user directory. **Rule:** bundled models are installed into `<extensionRoot>/models/` (read-only). The helper searches `modelsDir` (per-user downloads) first, then `<extensionRoot>/models/`.
* `python scripts/models.py download all` is the developer route.

---

## 7. GitHub Actions CI

### 7.1 `.github/workflows/ci.yml` (push to `main` / `master`, all PRs)
```yaml
jobs:
  web:
    strategy: { matrix: { os: [ubuntu-latest, windows-2022, macos-14] } }
    steps: checkout → setup-node (20.x, cache npm) → npm ci → npm run lint → npm run typecheck
           → npm run test:coverage → npm run build → npm run build:demo
           → (ubuntu only) upload-artifact dist/cep, dist/demo, coverage
           → (ubuntu only) node scripts/gen-third-party.mjs --check
  python:
    runs-on: ubuntu-latest
    steps: checkout → setup-python 3.12 → python -m unittest discover -s scripts/tests   # models.py, fetch-profanity, check-native arg parsing
```

### 7.2 `.github/workflows/native.yml` (push/PR touching `native/**`, `models/manifest.json`, `tests/fixtures/accelerators.json`)
```yaml
jobs:
  windows-msvc:
    runs-on: windows-2022
    steps: checkout → ilammy/msvc-dev-cmd (x64) → install Vulkan SDK (pinned version, e.g. humbletim/setup-vulkan-sdk or jakoch/install-vulkan-sdk-action)
           → cache native/.deps + FetchContent → cmake --preset ci-win-msvc → build Release → ctest -LE models → cmake --install → upload dist/native (win)
  windows-zig:                    # keeps the dev-box path green
    runs-on: windows-2022
    steps: checkout → setup-python 3.12 → pip install ziglang cmake ninja → python scripts/check-native.py → python scripts/native-local.py
  macos:
    runs-on: macos-14
    steps: checkout → cmake --preset ci-mac-arm64 → build → ctest -LE models
           → cmake --preset ci-mac-x64 → build → (softwareupdate --install-rosetta --agree-to-license; ctest under Rosetta, allowed to fail softly)
           → scripts/mac-universal.sh → upload dist/native (mac)
  portable-asan:
    runs-on: ubuntu-latest
    steps: checkout → cmake --preset portable-asan → build → ctest
  stt-smoke:
    needs: windows-msvc
    runs-on: windows-2022
    steps: restore models cache (key: manifest hash) → python scripts/models.py download whisper-tiny-en-dev silero-vad-v5.1.2
           → ctest -L models (TEXTHER_TEST_MODELS_DIR set) → TextherHelper transcribe samples/jfk.wav --model dev-tiny --json out.json → assert
  es-lib-standalone:
    runs-on: [windows-2022, macos-14] (matrix)
    steps: configure with -DTEXTHER_BUILD_ES_LIB_STANDALONE=ON -DTEXTHER_BUILD_HELPER=OFF → build
  premiere-sdk-plugins:
    if: ${{ vars.PREMIERE_SDK_AVAILABLE == 'true' }}
    strategy: { matrix: { os: [windows-2022, macos-14] } }
    steps: fetch the SDK archive from secret URL PREMIERE_SDK_URL (+ sha256 secret) into ./sdk (gitignored)
           → configure -DTEXTHER_BUILD_PREMIERE_SDK_PLUGINS=ON -DPREMIERE_SDK_ROOT=./sdk → build → upload premiere-plugins
```

### 7.3 `.github/workflows/release.yml` (tag `v*.*.*`)
1. Run `ci.yml` + `native.yml` jobs (reusable workflows via `workflow_call`).
2. `assemble` (ubuntu): download artefacts → `npm run build` with `dist/native` present → `npm run package:cep` (signs ZXP if secrets) → upload.
3. `installer-windows` (`windows-2022`): MSVC + Vulkan SDK → `cmake --preset ci-win-msvc` → `ctest --no-tests=error` → `cmake --install --component runtime` → `npm run build` + `npm run package:cep` → `iscc installer\win\Texther.iss` → SHA-256 checksums.
4. `installer-macos` (`macos-14`): `ci-mac-arm64` + `ctest --no-tests=error` + `ci-mac-x64` → `scripts/mac-universal.sh` → `npm run build` + `npm run package:cep` → `installer/mac/build-pkg.sh` → SHA-256 checksums.
5. `publish`: `SHA256SUMS.txt` for all assets, then a **draft** GitHub Release with notes from `CHANGELOG.md`. The `release` job fails if `models/manifest.json` has empty `sha256` for any `ship: true` model, or if `THIRD_PARTY_LICENSES.md` is stale.

All third-party actions are pinned to a commit SHA. `permissions: contents: read` by default (`contents: write` only for `publish`). No telemetry or upload outside GitHub.

---

## 8. Versioning
* SemVer, with the single source in `package.json` `version`. `npm run version:sync` writes it to `package.json`, `native/CMakeLists.txt` (`project(Texther VERSION x.y.z)`), and `installer/win/Texther.iss` (`#define MyAppVersion "x.y.z"`), while `cep/CSXS/manifest.xml.tmpl` (`${VERSION}` placeholder) and the `jsx` banner (`TX.VERSION`) read it at build time.
* `TX.VERSION`, the panel version and the helper version are compared at start-up. A mismatch shows the notice "Components out of sync — reinstall Texther".

---

## 9. Troubleshooting (README excerpt)
| Symptom | Fix |
|---|---|
| Panel not listed under Window ▸ Extensions | Unsigned dev build without PlayerDebugMode → `npm run debug:enable`. Wrong folder → check the junction path. Premiere < 25 → unsupported |
| Blank panel | Open DevTools at `localhost:8088`. `cep_node` undefined → `--enable-nodejs` missing from the manifest |
| "EvalScript error" | Settings ▸ Diagnostics ▸ Reload ExtendScript; check the `TX.VERSION` mismatch notice |
| Helper won't start (Windows) | SmartScreen blocked it → unblock via file properties; check `%LOCALAPPDATA%\Texther\logs` |
| Helper won't start (macOS) | Gatekeeper → System Settings ▸ Privacy & Security ▸ "Open Anyway" |
| GPU not used | Settings ▸ Helper shows the backends; Vulkan needs current GPU drivers; set Device=GPU to see the error |
| `texther://` links do nothing | Windows: Settings ▸ Deep links ▸ Register; macOS: launch `TextherHelper.app` once |
