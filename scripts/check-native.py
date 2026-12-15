#!/usr/bin/env python3
"""spec: BUILD_AND_INSTALL §2, NATIVE_STACK §9 — Local C++20 compile check using zig c++ / clang++ / g++."""
from concurrent.futures import ThreadPoolExecutor
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
NATIVE = ROOT / "native"
SOURCE_ROOTS = ("libs", "helper", "premiere", "tests")


def find_cxx_compiler() -> list[str]:
    venv_py = ROOT / ".venv-native" / ("Scripts" if sys.platform == "win32" else "bin") / ("python.exe" if sys.platform == "win32" else "python")
    if venv_py.exists():
        probe = subprocess.run(
            [str(venv_py), "-c", "import ziglang, os; print(os.path.join(os.path.dirname(ziglang.__file__), 'zig.exe' if os.name == 'nt' else 'zig'))"],
            capture_output=True,
            text=True,
        )
        if probe.returncode == 0 and probe.stdout.strip() and Path(probe.stdout.strip()).exists():
            return [probe.stdout.strip(), "c++", "-target", "x86_64-windows-gnu" if sys.platform == "win32" else "native"]
    venv_zig = ROOT / ".venv-native" / ("Scripts" if sys.platform == "win32" else "bin") / ("zig.exe" if sys.platform == "win32" else "zig")
    if venv_zig.exists():
        return [str(venv_zig), "c++"]
    zig = shutil.which("zig")
    if zig:
        return [zig, "c++"]
    for exe in ("clang++", "g++"):
        found = shutil.which(exe)
        if found:
            return [found]
    return []


def _is_excluded_path(rel_parts: tuple[str, ...]) -> bool:
    for part in rel_parts:
        if part in ("build", "_deps", ".deps") or part.startswith("build-"):
            return True
    return False


def collect_sources() -> list[Path]:
    sources: list[Path] = []
    for sub in SOURCE_ROOTS:
        root_dir = NATIVE / sub
        if not root_dir.exists():
            continue
        for p in sorted(root_dir.rglob("*.cpp")):
            rel_path = p.relative_to(NATIVE)
            if _is_excluded_path(rel_path.parts):
                continue
            rel = rel_path.as_posix()
            if sys.platform != "win32" and ("/win/" in rel or rel.endswith("_win.cpp") or "mf_" in rel):
                continue
            if sys.platform != "darwin" and ("/mac/" in rel or rel.endswith("_mac.cpp")):
                continue
            if rel.startswith("premiere/") and p.name == "plugin.cpp":
                continue
            # Skip MSVC-only COM/WinRT Media Foundation / UI Automation files under zig-gnu
            if any(tok in rel for tok in ("mf_decoder.cpp", "mf_frame_source.cpp", "ui_focus_win.cpp", "clipboard_win.cpp", "focus_watcher_win.cpp", "fonts_win.cpp")):
                continue
            sources.append(p)
    return sources


def main() -> int:
    compiler = find_cxx_compiler()
    if not compiler:
        print("check-native: no C++20 compiler found (install ziglang into .venv-native or clang++/g++).", file=sys.stderr)
        return 1

    includes = [
        NATIVE / "libs" / "tx_base" / "include",
        NATIVE / "libs" / "tx_net" / "include",
        NATIVE / "libs" / "tx_platform" / "include",
        NATIVE / "libs" / "tx_audio" / "include",
        NATIVE / "libs" / "tx_image" / "include",
        NATIVE / "libs" / "tx_video" / "include",
        NATIVE / "libs" / "tx_vision" / "include",
        NATIVE / "libs" / "tx_stt" / "include",
        NATIVE / "helper" / "src",
        NATIVE / "premiere" / "sdk_shim" / "include",
        NATIVE / "tests",
    ]
    inc_flags = [f"-I{d}" for d in includes if d.exists()]
    base_flags = ["-std=c++20", "-c", "-Wall", "-Wextra", "-Wno-unused-parameter", "-DTX_NO_THIRD_PARTY_DEPS=1"]

    sources = collect_sources()
    workers = max(2, min(6, (os.cpu_count() or 4)))
    print(f"check-native: compiling {len(sources)} C++20 translation units with {' '.join(compiler)} ({workers} workers)", flush=True)
    failures: list[tuple[Path, str]] = []

    with tempfile.TemporaryDirectory(prefix="tx-native-chk-") as td:
        tmp_dir = Path(td)

        def check_one(item: tuple[int, Path]) -> tuple[Path, str] | None:
            idx, src = item
            out_obj = tmp_dir / f"tu_{idx}.o"
            cmd = [*compiler, *base_flags, *inc_flags, str(src), "-o", str(out_obj)]
            proc = subprocess.run(cmd, capture_output=True, text=True)
            if proc.returncode != 0:
                return (src, (proc.stderr or proc.stdout).strip())
            return None

        with ThreadPoolExecutor(max_workers=workers) as pool:
            for res in pool.map(check_one, enumerate(sources)):
                if res is not None:
                    failures.append(res)

    if failures:
        print(f"check-native: {len(failures)} file(s) failed:", file=sys.stderr)
        for src, err in failures[:12]:
            print(f"\n--- {src.relative_to(ROOT)} ---\n{err}", file=sys.stderr)
        return 1

    print(f"check-native: OK ({len(sources)} C++20 translation units compiled cleanly)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
