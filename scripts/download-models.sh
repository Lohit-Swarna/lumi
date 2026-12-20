#!/bin/sh
# Downloads the default open models once (skips anything already present).
#   Piper voice: en_US-ljspeech-medium (LJ Speech dataset, public domain) from rhasspy/piper-voices
#   Whisper:     faster-whisper weights (MIT) are fetched by the app on first use, or here with PREFETCH_WHISPER=1
set -e
VOICE="${MA_PIPER_VOICE:-/models/piper/en_US-ljspeech-medium.onnx}"
VOICE_NAME="$(basename "$VOICE" .onnx)"
BASE="${PIPER_VOICES_URL:-https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0}"

if [ ! -f "$VOICE" ]; then
  # en_US-ljspeech-medium -> en/en_US/ljspeech/medium/en_US-ljspeech-medium.onnx
  lang="$(echo "$VOICE_NAME" | cut -d- -f1)"; family="$(echo "$lang" | cut -d_ -f1)"
  speaker="$(echo "$VOICE_NAME" | cut -d- -f2)"; quality="$(echo "$VOICE_NAME" | cut -d- -f3)"
  mkdir -p "$(dirname "$VOICE")"
  echo "Downloading Piper voice $VOICE_NAME ..."
  curl -fsSL -o "$VOICE.tmp" "$BASE/$family/$lang/$speaker/$quality/$VOICE_NAME.onnx"
  curl -fsSL -o "$VOICE.json" "$BASE/$family/$lang/$speaker/$quality/$VOICE_NAME.onnx.json"
  curl -fsSL -o "$(dirname "$VOICE")/$VOICE_NAME.MODEL_CARD" "$BASE/$family/$lang/$speaker/$quality/MODEL_CARD" || true
  mv "$VOICE.tmp" "$VOICE"
fi

if [ "${PREFETCH_WHISPER:-0}" = "1" ]; then
  python - <<PY
from faster_whisper import download_model
import os
download_model(os.environ.get("MA_WHISPER_MODEL", "small"), cache_dir=os.path.join(os.environ.get("MA_DATA_DIR", "/data"), "whisper"))
print("Whisper model ready")
PY
fi
