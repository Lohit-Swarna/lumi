#!/usr/bin/env bash
# Download the Piper text-to-speech program (rhasspy/piper 2023.11.14-2, MIT) for the target and
# place it where the Tauri app bundles it:
#
#   apps/desktop/src-tauri/binaries/piper-<target-triple>/   piper, its libraries and espeak-ng-data
#
# scripts/prepare-resources.mjs copies that folder to src-tauri/resources/piper/, and the app passes
# MA_PIPER_BINARY=<resources>/piper/piper[.exe] to the engine. Voices are downloaded by the engine
# during setup.
#
# Licences: Piper is MIT. The archive also contains espeak-ng (GPL-3.0-or-later) as a separate
# program/library used for pronunciation and onnxruntime (MIT); they are shipped unmodified, and
# the app's About screen lists them.
#
# macOS: the published macOS archives of this release do not contain the libraries Piper needs
# (libespeak-ng, libonnxruntime), so nothing is bundled there; Lumi's voice is then unavailable on
# macOS (answers are shown as text). Linux aarch64 is not pinned yet.
#
# Usage: scripts/fetch-piper.sh [--target <triple>] [--out <dir>] [--force]
set -euo pipefail

PIPER_TAG="2023.11.14-2"
BASE_URL="${PIPER_RELEASE_BASE:-https://github.com/rhasspy/piper/releases/download}"

sha_for() {
  case "$1" in
    piper_linux_x86_64.tar.gz)  echo a50cb45f355b7af1f6d758c1b360717877ba0a398cc8cbe6d2a7a3a26e225992 ;;
    piper_windows_amd64.zip)    echo f3c58906402b24f3a96d92145f58acba6d86c9b5db896d207f78dc80811efcea ;;
    *) echo "" ;;
  esac
}

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DESKTOP="$(cd "$HERE/.." && pwd)"
OUT="$DESKTOP/src-tauri/binaries"
TARGET=""
FORCE=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --target) TARGET="$2"; shift 2 ;;
    --out) OUT="$2"; shift 2 ;;
    --force) FORCE=1; shift ;;
    -h|--help) sed -n '2,22p' "$0"; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done
if [[ -z "$TARGET" ]]; then
  TARGET="$(rustc -vV 2>/dev/null | sed -n 's/^host: //p')"
fi

case "$TARGET" in
  x86_64-unknown-linux-gnu) ASSET="piper_linux_x86_64.tar.gz" ;;
  x86_64-pc-windows-msvc) ASSET="piper_windows_amd64.zip" ;;
  *-apple-darwin)
    echo "piper: not bundled on macOS (the $PIPER_TAG macOS archives lack Piper's libraries); skipping"
    exit 0 ;;
  *)
    echo "piper: no pinned Piper build for $TARGET; skipping"
    exit 0 ;;
esac

DEST="$OUT/piper-$TARGET"
STAMP="$DEST/.piper-build"
if [[ "$FORCE" != "1" && -f "$STAMP" && "$(cat "$STAMP")" == "$PIPER_TAG $ASSET" ]]; then
  echo "piper: $DEST is up to date ($PIPER_TAG)"
  exit 0
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
echo "==> downloading $ASSET ($PIPER_TAG)"
curl -fsSL --retry 3 -o "$WORK/$ASSET" "$BASE_URL/$PIPER_TAG/$ASSET"
WANT="$(sha_for "$ASSET")"
GOT="$( (sha256sum "$WORK/$ASSET" 2>/dev/null || shasum -a 256 "$WORK/$ASSET") | awk '{print $1}')"
if [[ "$GOT" != "$WANT" ]]; then
  echo "checksum mismatch for $ASSET: got $GOT, want $WANT" >&2
  exit 1
fi
mkdir -p "$WORK/x"
case "$ASSET" in
  *.zip) (cd "$WORK/x" && unzip -q "../$ASSET") ;;
  *) tar -xzf "$WORK/$ASSET" -C "$WORK/x" ;;
esac
[[ -d "$WORK/x/piper" ]] || { echo "unexpected archive layout" >&2; exit 1; }
rm -rf "$DEST"
mkdir -p "$OUT"
mv "$WORK/x/piper" "$DEST"
# not needed at run time
rm -rf "$DEST/pkgconfig" "$DEST/include" "$DEST"/*.dSYM
curl -fsSL "https://raw.githubusercontent.com/rhasspy/piper/$PIPER_TAG/LICENSE.md" -o "$DEST/LICENSE-piper.md" || true
cat > "$DEST/NOTICE.txt" <<'EOF'
Piper (https://github.com/rhasspy/piper) - MIT licence (LICENSE-piper.md).
espeak-ng (https://github.com/espeak-ng/espeak-ng) - GPL-3.0-or-later. Shipped unmodified as a
separate library/program used by Piper for pronunciation; source code is available from the
project page and from the Piper release this copy comes from.
onnxruntime (https://github.com/microsoft/onnxruntime) - MIT licence.
EOF
echo "$PIPER_TAG $ASSET" > "$STAMP"
if [[ "$TARGET" == *linux* ]]; then
  if "$DEST/piper" --help >/dev/null 2>&1 || LD_LIBRARY_PATH="$DEST" "$DEST/piper" --help >/dev/null 2>&1; then
    echo "piper: runs"
  else
    echo "piper: warning, '$DEST/piper --help' failed on this machine" >&2
  fi
fi
echo "==> piper: $DEST ($(du -sh "$DEST" | cut -f1))"
