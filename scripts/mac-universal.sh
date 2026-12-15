#!/usr/bin/env bash
# spec: BUILD_AND_INSTALL §4.3 — Combine separate macOS arm64 + x86_64 CMake installs into a Universal (fat) bundle via lipo
set -euo pipefail

ARM64_BUILD="${1:-native/build/mac-arm64}"
X64_BUILD="${2:-native/build/mac-x64}"
OUT_PREFIX="${3:-dist/native}"
CONFIG="${TEXTHER_BUILD_CONFIG:-Release}"

if [ ! -d "$ARM64_BUILD" ]; then
  echo "mac-universal: arm64 build directory not found: $ARM64_BUILD" >&2
  exit 1
fi
if [ ! -d "$X64_BUILD" ]; then
  echo "mac-universal: x86_64 build directory not found: $X64_BUILD" >&2
  exit 1
fi

STAGE_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/texther-mac-universal.XXXXXX")"
trap 'rm -rf "$STAGE_ROOT"' EXIT

STAGE_ARM64="$STAGE_ROOT/arm64"
STAGE_X64="$STAGE_ROOT/x64"
mkdir -p "$STAGE_ARM64" "$STAGE_X64" "$OUT_PREFIX"

echo "mac-universal: installing runtime component (config=$CONFIG)..."
cmake --install "$ARM64_BUILD" --config "$CONFIG" --component runtime --prefix "$STAGE_ARM64"
cmake --install "$X64_BUILD" --config "$CONFIG" --component runtime --prefix "$STAGE_X64"

if [ ! -d "$STAGE_ARM64/bin/macos" ] || [ ! -d "$STAGE_X64/bin/macos" ]; then
  echo "mac-universal: expected bin/macos in both staged installs" >&2
  exit 1
fi

rm -rf "$OUT_PREFIX/bin/macos"
mkdir -p "$OUT_PREFIX/bin/macos"
cp -R "$STAGE_ARM64/bin/macos/." "$OUT_PREFIX/bin/macos/"

MERGED_COUNT=0
while IFS= read -r -d '' arm_file; do
  rel="${arm_file#"$STAGE_ARM64/"}"
  x64_file="$STAGE_X64/$rel"
  out_file="$OUT_PREFIX/$rel"

  # Skip symlinks (preserved by cp -R)
  if [ -L "$arm_file" ]; then
    continue
  fi

  file_desc="$(file -b "$arm_file")"
  if [[ "$file_desc" == *Mach-O* ]]; then
    if [ ! -f "$x64_file" ]; then
      echo "mac-universal: missing matching x86_64 Mach-O binary for $rel" >&2
      exit 1
    fi
    lipo -create "$arm_file" "$x64_file" -output "$out_file"
    archs="$(lipo -archs "$out_file")"
    if [[ "$archs" != *arm64* ]] || [[ "$archs" != *x86_64* ]]; then
      echo "mac-universal: expected universal arm64+x86_64 in $rel, got: $archs" >&2
      exit 1
    fi
    MERGED_COUNT=$((MERGED_COUNT + 1))
    echo "mac-universal: merged $rel ($archs)"
    if command -v vtool >/dev/null 2>&1; then
      vtool -show-build "$out_file" | grep -E "minos|platform" || true
    fi
  fi
done < <(find "$STAGE_ARM64/bin/macos" -type f -print0)

if [ "$MERGED_COUNT" -lt 1 ]; then
  echo "mac-universal: no Mach-O binaries found to merge under $STAGE_ARM64/bin/macos" >&2
  exit 1
fi

echo "mac-universal: OK ($MERGED_COUNT Universal Mach-O binary/binaries written to $OUT_PREFIX/bin/macos)"
