#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SKIP_BUILD=0

for arg in "$@"; do
  case "$arg" in
    --skip-build)
      SKIP_BUILD=1
      ;;
    -h|--help)
      echo "Usage: ./install.sh [--skip-build]"
      echo "Builds and installs Ajna-Flow binary, icon, and .desktop launcher entry into ~/.local."
      exit 0
      ;;
    *)
      echo "Error: unknown option '$arg'. Run './install.sh --help' for usage." >&2
      exit 1
      ;;
  esac
done

cd "$REPO_DIR"

if [[ "$SKIP_BUILD" -eq 0 ]]; then
  if [[ ! -d "$REPO_DIR/node_modules" ]]; then
    echo "==> Installing frontend dependencies..."
    if [[ -f "$REPO_DIR/package-lock.json" ]]; then
      npm ci
    else
      npm install
    fi
  fi
  echo "==> Building Ajna-Flow release binary..."
  npm run tauri build -- --no-bundle
fi

BINARY_PATH="$REPO_DIR/src-tauri/target/release/ajna-flow"
if [[ ! -f "$BINARY_PATH" ]]; then
  echo "Error: release binary not found at $BINARY_PATH. Run without --skip-build first." >&2
  exit 1
fi

DATA_HOME="${XDG_DATA_HOME:-${HOME}/.local/share}"
BIN_DIR="${HOME}/.local/bin"
APPS_DIR="${DATA_HOME}/applications"
ICONS_DIR="${DATA_HOME}/icons/hicolor"

echo "==> Installing binary to ${BIN_DIR}/ajna-flow..."
install -Dm755 "$BINARY_PATH" "${BIN_DIR}/ajna-flow"

echo "==> Installing application icons..."
install -Dm644 "$REPO_DIR/src-tauri/icons/icon.svg" "${ICONS_DIR}/scalable/apps/ajna-flow.svg"
install -Dm644 "$REPO_DIR/src-tauri/icons/icon.png" "${ICONS_DIR}/512x512/apps/ajna-flow.png"
install -Dm644 "$REPO_DIR/src-tauri/icons/128x128.png" "${ICONS_DIR}/128x128/apps/ajna-flow.png"
install -Dm644 "$REPO_DIR/src-tauri/icons/32x32.png" "${ICONS_DIR}/32x32/apps/ajna-flow.png"

echo "==> Creating desktop launcher entry at ${APPS_DIR}/ajna-flow.desktop..."
mkdir -p "$APPS_DIR"
cat > "${APPS_DIR}/ajna-flow.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Ajna-Flow
GenericName=Spatial Note-Taking & Ink App
Comment=Local-first infinite Canvases, paginated Notebooks, PDF annotation, and stylus Ink Tools
Exec="${BIN_DIR}/ajna-flow"
Icon=ajna-flow
Terminal=false
Categories=Office;Graphics;Education;Utility;
Keywords=notes;canvas;notebook;pdf;wacom;stylus;ink;
StartupWMClass=ajna-flow
EOF

chmod 644 "${APPS_DIR}/ajna-flow.desktop"

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$APPS_DIR" >/dev/null 2>&1 || true
fi

if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -f -t "$ICONS_DIR" >/dev/null 2>&1 || true
fi

echo ""
echo "Ajna-Flow installed successfully!"
echo "  Binary:   ${BIN_DIR}/ajna-flow"
echo "  Launcher: ${APPS_DIR}/ajna-flow.desktop"
echo "  Icon:     ${ICONS_DIR}/scalable/apps/ajna-flow.svg"

if [[ ":${PATH}:" != *":${BIN_DIR}:"* ]]; then
  echo ""
  echo "Note: ${BIN_DIR} is not in your PATH. You can still launch Ajna-Flow from your app launcher."
fi
