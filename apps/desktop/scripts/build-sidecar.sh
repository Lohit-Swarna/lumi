#!/usr/bin/env bash
# Build the MeetMind AI backend (services/api) into a single-file executable with PyInstaller and
# place it where Tauri expects an `externalBin` sidecar:
#   apps/desktop/src-tauri/binaries/meetmind-api-<target-triple>[.exe]
#
# Usage: scripts/build-sidecar.sh [--target <triple>] [--python <python>] [--no-stt] [--with-pyav] [--reuse-venv]
#   --target      defaults to the host triple reported by `rustc -vV`
#   --python      Python 3.11+ interpreter used to create the build venv (default: python3)
#   --no-stt      leave out faster-whisper / ctranslate2 (smaller binary, no local transcription)
#   --with-pyav   bundle the real PyAV (its wheels ship FFmpeg with GPL parts such as libx264);
#                 by default sidecar/stubs/av replaces it (the backend never decodes audio files)
#   --reuse-venv  keep the previous build venv (faster, but stale packages may linger)
#
# PyInstaller cannot cross-compile: build each OS/arch on that OS/arch (see ci/desktop-release.yml).
# On macOS, a universal build is not supported; build aarch64 and x86_64 separately.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DESKTOP="$(cd "$HERE/.." && pwd)"
ROOT="$(cd "$DESKTOP/../.." && pwd)"
API_SRC="$ROOT/services/api"
BUILD="$DESKTOP/.sidecar-build"
PYTHON="${PYTHON:-python3}"
TARGET=""
WITH_STT=1
WITH_PYAV=0
REUSE_VENV=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --target) TARGET="$2"; shift 2 ;;
    --python) PYTHON="$2"; shift 2 ;;
    --no-stt) WITH_STT=0; shift ;;
    --with-pyav) WITH_PYAV=1; shift ;;
    --reuse-venv) REUSE_VENV=1; shift ;;
    -h|--help) sed -n '2,17p' "$0"; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

if [[ -z "$TARGET" ]]; then
  TARGET="$(rustc -vV | sed -n 's/^host: //p')"
fi
[[ -n "$TARGET" ]] || { echo "could not determine the target triple; pass --target" >&2; exit 2; }

EXT=""
case "$TARGET" in *windows*) EXT=".exe" ;; esac

echo "==> building meetmind-api for $TARGET (stt=$WITH_STT)"
mkdir -p "$BUILD" "$DESKTOP/src-tauri/binaries"

# Copy the backend sources so that pip/setuptools never write build artefacts into services/api.
rm -rf "$BUILD/src"
mkdir -p "$BUILD/src"
( cd "$API_SRC" && tar --exclude='__pycache__' --exclude='tests' --exclude='data' --exclude='*.egg-info' \
    --exclude='build' --exclude='.venv' -cf - . ) | ( cd "$BUILD/src" && tar -xf - )

[[ "$REUSE_VENV" == "1" ]] || rm -rf "$BUILD/venv"
if [[ ! -x "$BUILD/venv/bin/python" && ! -x "$BUILD/venv/Scripts/python.exe" ]]; then
  "$PYTHON" -m venv "$BUILD/venv"
fi
if [[ -x "$BUILD/venv/bin/python" ]]; then VPY="$BUILD/venv/bin/python"; else VPY="$BUILD/venv/Scripts/python.exe"; fi

"$VPY" -m pip install --upgrade --quiet pip wheel
EXTRA=""
[[ "$WITH_STT" == "1" ]] && EXTRA="[stt]"
# alembic (schema migrations) and trafilatura (article extraction) are imported lazily by the
# backend; they are installed explicitly so the sidecar has them even if pyproject.toml lags behind.
"$VPY" -m pip install --quiet "$BUILD/src$EXTRA" "alembic>=1.13" "trafilatura>=1.8" \
  "pyinstaller>=6.10" "pyinstaller-hooks-contrib>=2024.8"

PYI_ARGS=(
  --noconfirm --clean --onefile
  --name meetmind-api
  --distpath "$BUILD/dist" --workpath "$BUILD/work" --specpath "$BUILD"
  --additional-hooks-dir "$DESKTOP/sidecar/hooks"
  # uvicorn picks its loop/protocol implementations by import string at runtime.
  --collect-submodules uvicorn
  --hidden-import app.main
  # package data (meeting-bot JS, mock pages) and the Alembic migrations: sidecar/hooks/hook-app.py
  --collect-data trafilatura --collect-data justext
  # Playwright's Python package carries a Node driver (needed for the participant bot). The
  # browsers themselves live in ~/.cache/ms-playwright and are NOT bundled; the desktop app
  # points MA_BROWSER_EXECUTABLE at the user's installed Chrome/Edge instead.
  --collect-data playwright
  # not used by the backend; keeps the binary smaller
  --exclude-module tkinter --exclude-module matplotlib --exclude-module IPython --exclude-module pytest
)
if [[ "$WITH_STT" == "1" ]]; then
  PYI_ARGS+=(--collect-all faster_whisper --collect-all ctranslate2 --collect-data tokenizers)
  if [[ "$WITH_PYAV" != "1" ]]; then
    "$VPY" -m pip uninstall --quiet -y av
    PYI_ARGS+=(--paths "$DESKTOP/sidecar/stubs")
  fi
fi

"$VPY" -m PyInstaller "${PYI_ARGS[@]}" "$DESKTOP/sidecar/entry.py"

OUT="$DESKTOP/src-tauri/binaries/meetmind-api-$TARGET$EXT"
cp "$BUILD/dist/meetmind-api$EXT" "$OUT"
chmod +x "$OUT" || true

echo "==> smoke test: $OUT --check"
MA_DATA_DIR="$BUILD/check-data" MA_LLM_BACKEND=fake MA_STT_BACKEND=fake MA_TTS_BACKEND=fake "$OUT" --check
if [[ "$WITH_STT" == "1" ]]; then
  MA_DATA_DIR="$BUILD/check-data" MA_LLM_BACKEND=fake MA_STT_BACKEND=fake MA_TTS_BACKEND=fake "$OUT" --check-stt
fi

echo "==> smoke test: run the server with fake AI backends"
"$VPY" "$DESKTOP/sidecar/smoke_test.py" "$OUT" --port "${SMOKE_PORT:-8765}"

ls -lh "$OUT"
echo "==> done: $OUT"
