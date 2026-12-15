#!/usr/bin/env python3
"""spec: BUILD_AND_INSTALL §2 — Local CMake+Ninja native build helper."""
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
NATIVE = ROOT / "native"
BUILD_DIR = NATIVE / "build" / "local"


def find_tool(name: str) -> str | None:
    venv_bin = ROOT / ".venv-native" / ("Scripts" if sys.platform == "win32" else "bin")
    cand = venv_bin / (f"{name}.exe" if sys.platform == "win32" else name)
    if cand.exists():
        return str(cand)
    return shutil.which(name)


def main() -> int:
    cmake = find_tool("cmake")
    ninja = find_tool("ninja")
    if not cmake:
        print("native-local: cmake not found (install cmake or run inside .venv-native).", file=sys.stderr)
        return 1

    BUILD_DIR.mkdir(parents=True, exist_ok=True)
    cfg = [cmake, "-S", str(NATIVE), "-B", str(BUILD_DIR), "-DCMAKE_BUILD_TYPE=Release", "-DTX_FETCH_THIRD_PARTY=OFF"]
    if ninja:
        cfg += ["-G", "Ninja", f"-DCMAKE_MAKE_PROGRAM={ninja}"]
    res = subprocess.run(cfg)
    if res.returncode != 0:
        return res.returncode
    return subprocess.run([cmake, "--build", str(BUILD_DIR)]).returncode


if __name__ == "__main__":
    raise SystemExit(main())
