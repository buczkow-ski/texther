#!/usr/bin/env bash
# spec: BUILD_AND_INSTALL §5.2 & SIMPLE_INSTALLER_PLAN §3 — macOS universal .pkg + .dmg installer (per-user home domain, no sudo, Premiere & helper stop, codesign, LaunchServices, Uninstaller)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
VERSION="$(node -p "require('$ROOT/package.json').version")"
STAGE="$ROOT/dist/mac-pkg-stage"
DMG_STAGE="$ROOT/dist/mac-dmg-stage"
OUT="$ROOT/dist/installers"
EXT_DST="$STAGE/Library/Application Support/Adobe/CEP/extensions/com.texther.premiere"

rm -rf "$STAGE" "$DMG_STAGE"
mkdir -p "$EXT_DST" "$DMG_STAGE" "$OUT"
cp -R "$ROOT/dist/cep/." "$EXT_DST/"

# Never ship CEP dev remote debugging ports in production installers (BUILD_AND_INSTALL §2.4)
rm -f "$EXT_DST/.debug"

# Code-sign native helper & libraries (Developer ID if configured; ad-hoc fallback required for Apple Silicon arm64)
HELPER_APP_STAGE="$EXT_DST/bin/macos/TextherHelper.app"
ENTITLEMENTS="$ROOT/native/helper/resources/mac/entitlements.plist"
if command -v codesign >/dev/null 2>&1 && [ -d "$HELPER_APP_STAGE" ]; then
  SIGN_ID="${MACOS_DEVELOPER_ID_APP:--}"
  SIGN_ARGS=(--force --sign "$SIGN_ID")
  if [ "$SIGN_ID" != "-" ]; then
    SIGN_ARGS+=(--options runtime --timestamp)
    if [ -f "$ENTITLEMENTS" ]; then
      SIGN_ARGS+=(--entitlements "$ENTITLEMENTS")
    fi
    echo "build-pkg: signing TextherHelper.app with Developer ID ($SIGN_ID)"
  else
    echo "build-pkg: ad-hoc signing TextherHelper.app (codesign -s - for Apple Silicon compatibility)"
  fi

  # Sign nested dylibs/frameworks inside-out before signing the .app bundle
  while IFS= read -r -d '' dylib; do
    codesign "${SIGN_ARGS[@]}" "$dylib"
  done < <(find "$EXT_DST/bin/macos" -type f \( -name "*.dylib" -o -name "*.so" \) -print0)

  codesign "${SIGN_ARGS[@]}" "$HELPER_APP_STAGE"
fi

SCRIPTS_DIR="$STAGE/scripts"
mkdir -p "$SCRIPTS_DIR"

cat > "$SCRIPTS_DIR/preinstall" <<'EOF'
#!/usr/bin/env bash
if pgrep -fi "Adobe Premiere Pro" >/dev/null 2>&1; then
  echo "Please save your project and quit Adobe Premiere Pro before installing Texther." >&2
  exit 1
fi

# Stop any running TextherHelper gracefully via session.json, then pkill fallback
USER_HOME="${HOME:-}"
if [ -z "$USER_HOME" ] || [ "$USER_HOME" = "/var/root" ]; then
  CONSOLE_USER="$(stat -f%Su /dev/console 2>/dev/null || echo "")"
  if [ -n "$CONSOLE_USER" ] && [ "$CONSOLE_USER" != "root" ]; then
    USER_HOME="$(dscl . -read "/Users/$CONSOLE_USER" NFSHomeDirectory 2>/dev/null | awk '{print $2}' || echo "/Users/$CONSOLE_USER")"
  fi
fi
if [ -n "$USER_HOME" ]; then
  SESSION_FILE="$USER_HOME/Library/Application Support/Texther/run/session.json"
  if [ -f "$SESSION_FILE" ] && command -v curl >/dev/null 2>&1 && command -v python3 >/dev/null 2>&1; then
    PORT="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("port",""))' "$SESSION_FILE" 2>/dev/null || true)"
    TOKEN="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("token",""))' "$SESSION_FILE" 2>/dev/null || true)"
    if [ -n "$PORT" ] && [ -n "$TOKEN" ]; then
      curl -sf --max-time 2 -X POST -H "Authorization: Bearer $TOKEN" "http://127.0.0.1:${PORT}/v1/shutdown" >/dev/null 2>&1 || true
    fi
  fi
fi
pkill -x TextherHelper >/dev/null 2>&1 || true
exit 0
EOF
chmod +x "$SCRIPTS_DIR/preinstall"

cat > "$SCRIPTS_DIR/postinstall" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
TARGET_ROOT="${2:-$HOME/Library}"
HELPER_APP="$TARGET_ROOT/Application Support/Adobe/CEP/extensions/com.texther.premiere/bin/macos/TextherHelper.app"

if [ "$(id -u)" -eq 0 ]; then
  CONSOLE_USER="$(stat -f%Su /dev/console 2>/dev/null || echo "")"
  if [ -n "$CONSOLE_USER" ] && [ "$CONSOLE_USER" != "root" ]; then
    for v in 11 12 13; do
      sudo -u "$CONSOLE_USER" defaults write "com.adobe.CSXS.${v}" PlayerDebugMode 1 || true
    done
    if [ -d "$HELPER_APP" ]; then
      sudo -u "$CONSOLE_USER" /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$HELPER_APP" || true
    fi
  fi
else
  for v in 11 12 13; do
    defaults write "com.adobe.CSXS.${v}" PlayerDebugMode 1 || true
  done
  if [ -d "$HELPER_APP" ]; then
    /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$HELPER_APP" || true
  fi
fi
exit 0
EOF
chmod +x "$SCRIPTS_DIR/postinstall"

COMPONENT_PKG="$STAGE/com.texther.premiere-component.pkg"
COMPONENT_PLIST="$STAGE/components.plist"
pkgbuild --analyze --root "$STAGE/Library" "$COMPONENT_PLIST"
/usr/libexec/PlistBuddy -c "Set :0:BundleIsRelocatable false" "$COMPONENT_PLIST" 2>/dev/null || true

pkgbuild \
  --root "$STAGE/Library" \
  --component-plist "$COMPONENT_PLIST" \
  --install-location "/Library" \
  --scripts "$SCRIPTS_DIR" \
  --identifier "com.texther.premiere.pkg" \
  --version "$VERSION" \
  "$COMPONENT_PKG"

DIST_XML="$STAGE/Distribution.xml"
sed "s/__VERSION__/${VERSION}/g" "$ROOT/installer/mac/Distribution.xml" > "$DIST_XML"

PKG_PATH="$OUT/Texther-${VERSION}-macos-universal.pkg"
productbuild \
  --distribution "$DIST_XML" \
  --package-path "$STAGE" \
  --version "$VERSION" \
  "$PKG_PATH"

cp "$PKG_PATH" "$DMG_STAGE/"
cat > "$DMG_STAGE/Uninstall Texther.command" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
echo "Stopping TextherHelper and removing Texther extension..."
pkill -x TextherHelper >/dev/null 2>&1 || true
USER_EXT="$HOME/Library/Application Support/Adobe/CEP/extensions/com.texther.premiere"
if [ -e "$USER_EXT" ]; then
  rm -rf "$USER_EXT"
  echo "Removed: $USER_EXT"
fi
SYS_EXT="/Library/Application Support/Adobe/CEP/extensions/com.texther.premiere"
if [ -e "$SYS_EXT" ]; then
  echo "Found legacy system-wide copy at $SYS_EXT (requires admin password):"
  sudo rm -rf "$SYS_EXT"
fi
read -r -p "Remove user settings, caption sets & downloaded models in ~/Library/Application Support/Texther? [y/N] " ans
if [[ "${ans:-N}" =~ ^[Yy]$ ]]; then
  rm -rf "$HOME/Library/Application Support/Texther" "$HOME/Library/Caches/Texther"
fi
echo "Texther uninstalled."
EOF
chmod +x "$DMG_STAGE/Uninstall Texther.command"

DMG_PATH="$OUT/Texther-${VERSION}-macos-universal.dmg"
if command -v hdiutil >/dev/null 2>&1; then
  hdiutil create -volname "Texther ${VERSION}" -srcfolder "$DMG_STAGE" -ov -format UDZO "$DMG_PATH"
  echo "Built macOS DMG: $DMG_PATH"
else
  echo "Built macOS PKG: $PKG_PATH (hdiutil unavailable on non-macOS host)"
fi
