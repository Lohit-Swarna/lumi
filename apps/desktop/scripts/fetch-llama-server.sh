#!/usr/bin/env bash
# Download the pinned llama.cpp release (ggml-org/llama.cpp, MIT) and place its llama-server where the
# Tauri app bundles it:
#
#   apps/desktop/src-tauri/binaries/llama-server-<target-triple>[.exe]     the Tauri `externalBin` sidecar
#   apps/desktop/src-tauri/binaries/llama-libs-<target-triple>/            its shared libraries (+ LICENSE)
#
# The backend starts the sidecar itself (MA_LLM_BACKEND=llamacpp). The desktop app passes
#   MA_LLAMA_SERVER_BINARY=<path of the bundled llama-server>
#   MA_LLAMA_LIB_DIR=<path of the bundled llama-libs folder>
# (the backend then runs llama-server from that folder, which is where ggml looks for its CPU/GPU
# backend libraries, and adds it to LD_LIBRARY_PATH / DYLD_FALLBACK_LIBRARY_PATH / PATH).
#
# Usage: scripts/fetch-llama-server.sh [--target <triple>] [--variant cpu|vulkan] [--out <dir>] [--force]
#   --target   x86_64-unknown-linux-gnu | aarch64-apple-darwin | x86_64-apple-darwin | x86_64-pc-windows-msvc
#              (default: the host triple from `rustc -vV`, else guessed from uname)
#   --variant  Windows only: cpu (default) or vulkan (GPU acceleration on most AMD/NVIDIA/Intel GPUs).
#              The macOS arm64 build uses Metal (the Intel macOS build is CPU + Accelerate); the Linux build is CPU-only.
#   --out      output folder (default: apps/desktop/src-tauri/binaries)
#   --force    download again even when the pinned build is already in place
#
# Every archive is checked against the SHA-256 pinned below before anything is extracted.
set -euo pipefail

LLAMA_TAG="b13000"
BASE_URL="${LLAMA_RELEASE_BASE:-https://github.com/ggml-org/llama.cpp/releases/download}"

# SHA-256 of the release assets of $LLAMA_TAG (recorded from the GitHub release on 2026-12-23).
sha_for() {
  case "$1" in
    llama-b13000-bin-ubuntu-x64.tar.gz)    echo a36d4c8c7e7cd80f6bef6d99289a6141d5adc6810c3854eaf3e0fe193179ed7a ;;
    llama-b13000-bin-macos-arm64.tar.gz)   echo 45beee869ac4b17626406e58dfc8bc94935aabe34551b235fd1fbf3f67e6fca2 ;;
    llama-b13000-bin-macos-x64.tar.gz)     echo bfb6da6661087f965e53f23b3de8819f4a0bc64e4181c18da30160a2cad8af6e ;;
    llama-b13000-bin-win-cpu-x64.zip)      echo 1aede794052099e77726f36176073ed263c1dd266462ca65d677483db0d59555 ;;
    llama-b13000-bin-win-vulkan-x64.zip)   echo 4e78b39b8816fff9458b1ace49026b6a282512b73c6d813f4a2e7a95c0aba32b ;;
    *) echo "" ;;
  esac
}

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DESKTOP="$(cd "$HERE/.." && pwd)"
OUT="$DESKTOP/src-tauri/binaries"
TARGET=""
VARIANT="cpu"
FORCE=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --target) TARGET="$2"; shift 2 ;;
    --variant) VARIANT="$2"; shift 2 ;;
    --out) OUT="$2"; shift 2 ;;
    --force) FORCE=1; shift ;;
    -h|--help) sed -n '2,25p' "$0"; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

if [[ -z "$TARGET" ]]; then
  if command -v rustc >/dev/null 2>&1; then
    TARGET="$(rustc -vV | sed -n 's/^host: //p')"
  else
    case "$(uname -s)-$(uname -m)" in
      Linux-x86_64) TARGET="x86_64-unknown-linux-gnu" ;;
      Darwin-arm64) TARGET="aarch64-apple-darwin" ;;
      Darwin-x86_64) TARGET="x86_64-apple-darwin" ;;
      MINGW*-x86_64|MSYS*-x86_64|CYGWIN*-x86_64) TARGET="x86_64-pc-windows-msvc" ;;
      *) echo "cannot guess the target triple; pass --target" >&2; exit 2 ;;
    esac
  fi
fi

EXE=""
case "$TARGET" in
  x86_64-unknown-linux-gnu) ASSET="llama-$LLAMA_TAG-bin-ubuntu-x64.tar.gz" ;;
  aarch64-apple-darwin)     ASSET="llama-$LLAMA_TAG-bin-macos-arm64.tar.gz" ;;
  x86_64-apple-darwin)      ASSET="llama-$LLAMA_TAG-bin-macos-x64.tar.gz" ;;
  x86_64-pc-windows-msvc)
    EXE=".exe"
    case "$VARIANT" in
      cpu) ASSET="llama-$LLAMA_TAG-bin-win-cpu-x64.zip" ;;
      vulkan) ASSET="llama-$LLAMA_TAG-bin-win-vulkan-x64.zip" ;;
      *) echo "unknown variant: $VARIANT (cpu or vulkan)" >&2; exit 2 ;;
    esac ;;
  *) echo "unsupported target: $TARGET" >&2; exit 2 ;;
esac
if [[ "$VARIANT" != "cpu" && "$TARGET" != "x86_64-pc-windows-msvc" ]]; then
  echo "--variant applies to Windows only (macOS arm64 uses Metal; Intel macOS and Linux are CPU builds)" >&2
  exit 2
fi

SIDECAR="$OUT/llama-server-$TARGET$EXE"
LIBS="$OUT/llama-libs-$TARGET"
STAMP="$LIBS/.llama-build"
if [[ $FORCE -eq 0 && -x "$SIDECAR" && -f "$STAMP" && "$(cat "$STAMP")" == "$ASSET" ]]; then
  echo "llama-server $LLAMA_TAG ($ASSET) is already in place: $SIDECAR"
  exit 0
fi

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

WORK="$(mktemp -d "${TMPDIR:-/tmp}/llama-fetch.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/download" "$WORK/extract"

echo "downloading $ASSET ..."
curl -fL --retry 3 --retry-delay 2 --proto '=https' --tlsv1.2 -o "$WORK/download/$ASSET" "$BASE_URL/$LLAMA_TAG/$ASSET"

EXPECTED="$(sha_for "$ASSET")"
ACTUAL="$(sha256_of "$WORK/download/$ASSET")"
if [[ -n "$EXPECTED" ]]; then
  if [[ "$ACTUAL" != "$EXPECTED" ]]; then
    echo "SHA-256 mismatch for $ASSET: expected $EXPECTED, got $ACTUAL" >&2
    exit 1
  fi
  echo "SHA-256 verified ($ACTUAL)"
else
  echo "warning: no pinned SHA-256 for $ASSET; got $ACTUAL" >&2
fi

case "$ASSET" in
  *.tar.gz) tar -xzf "$WORK/download/$ASSET" -C "$WORK/extract" ;;
  *.zip) unzip -q "$WORK/download/$ASSET" -d "$WORK/extract" ;;
esac

SERVER="$(find "$WORK/extract" -type f -name "llama-server$EXE" | head -n 1)"
if [[ -z "$SERVER" ]]; then
  echo "llama-server$EXE not found in $ASSET" >&2
  exit 1
fi
SRC_DIR="$(dirname "$SERVER")"

mkdir -p "$OUT"
rm -rf "$LIBS"
mkdir -p "$LIBS"
cp "$SERVER" "$SIDECAR"
chmod 755 "$SIDECAR"
# shared libraries (keep symlinks: libfoo.so -> libfoo.so.1 -> libfoo.so.1.2.0)
shopt -s nullglob
for lib in "$SRC_DIR"/*.so "$SRC_DIR"/*.so.* "$SRC_DIR"/*.dylib "$SRC_DIR"/*.dll; do
  cp -P "$lib" "$LIBS/"
done
shopt -u nullglob
for doc in LICENSE LICENSE.txt licenses; do
  [[ -e "$SRC_DIR/$doc" ]] && cp -R "$SRC_DIR/$doc" "$LIBS/"
done
[[ -e "$LIBS/LICENSE" || -e "$LIBS/LICENSE.txt" ]] || \
  curl -fsSL "https://raw.githubusercontent.com/ggml-org/llama.cpp/$LLAMA_TAG/LICENSE" -o "$LIBS/LICENSE" || true
echo "$ASSET" > "$STAMP"

if [[ "$TARGET" == *apple-darwin && "$(uname -s)" == "Darwin" ]]; then
  # the bundled sidecar lives in Contents/MacOS and the libraries in Contents/Resources/llama-libs:
  # add that folder to the sidecar's rpath (it already has @loader_path) and re-sign ad hoc
  # (the Tauri build signs it again with the real identity)
  install_name_tool -add_rpath "@executable_path/../Resources/llama-libs" "$SIDECAR" 2>/dev/null || true
  codesign --force -s - "$SIDECAR" >/dev/null 2>&1 || true
  xattr -dr com.apple.quarantine "$LIBS" "$SIDECAR" 2>/dev/null || true
fi

# check that it runs, when it was built for this machine
HOST_OK=0
case "$(uname -s)-$(uname -m)-$TARGET" in
  Linux-x86_64-x86_64-unknown-linux-gnu|Darwin-arm64-aarch64-apple-darwin|Darwin-x86_64-x86_64-apple-darwin) HOST_OK=1 ;;
esac
if [[ $HOST_OK -eq 1 ]]; then
  if VERSION="$(cd "$LIBS" && LD_LIBRARY_PATH="$LIBS" DYLD_FALLBACK_LIBRARY_PATH="$LIBS" "$SIDECAR" --version 2>&1 | grep -m1 -i version)"; then
    echo "runs: $VERSION"
  else
    echo "warning: $SIDECAR did not run on this machine" >&2
  fi
fi

echo "sidecar:   $SIDECAR"
echo "libraries: $LIBS ($(find "$LIBS" -maxdepth 1 \( -name '*.so*' -o -name '*.dylib' -o -name '*.dll' \) | wc -l | tr -d ' ') files)"
