#!/usr/bin/env bash
# Real meeting-detection and audio-capture tests on Linux (src-tauri/tests/linux_real.rs).
#
# Sets up what a desktop has, inside a container if needed:
#   - an X server (Xvfb :97) when DISPLAY is not set,
#   - a PulseAudio server with a null sink ("speakers", the default sink, whose monitor is what
#     the user hears) and a null source ("microphone", the default source),
# then runs the #[ignore]d tests:
#   real_detection_fires_and_ends     a process named "zoom" records from the microphone and an X
#                                     window is titled "Meet - abc-defg-hij - Google Chrome": both are
#                                     detected, and end ~20 s after they go away
#   real_capture_streams_speech_at_16k espeak-ng speaks into the speakers; Lumi's capture (mic +
#                                     monitor) streams 16 kHz mono PCM16 with speech energy to a local
#                                     WebSocket, and its own recording is not taken for a meeting
#
# Needs: Xvfb, pulseaudio, pulseaudio-utils (pactl, pacat), espeak-ng
#   sudo apt-get install -y xvfb pulseaudio pulseaudio-utils espeak-ng
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$HERE/../src-tauri"

STARTED_X=""
if [[ -z "${DISPLAY:-}" ]]; then
  Xvfb :97 -screen 0 1280x800x24 -nolisten tcp >/dev/null 2>&1 &
  STARTED_X=$!
  export DISPLAY=:97
  sleep 1
fi

if ! pactl info >/dev/null 2>&1; then
  pulseaudio --daemonize=yes --exit-idle-time=-1 --disallow-exit >/dev/null 2>&1 || true
  sleep 1
fi
pactl info >/dev/null
SINK=lumi_test_speakers
SRC=lumi_test_mic
pactl list short sinks | grep -q "$SINK" || pactl load-module module-null-sink sink_name=$SINK >/dev/null
pactl list short sources | grep -q -P "\t$SRC\t" || pactl load-module module-null-source source_name=$SRC >/dev/null
pactl set-default-sink $SINK
pactl set-default-source $SRC
echo "sound server: $(pactl info | sed -n 's/^Server Name: //p'); default sink $SINK, default source $SRC"

cleanup() { [[ -n "$STARTED_X" ]] && kill "$STARTED_X" 2>/dev/null || true; }
trap cleanup EXIT

cargo test --test linux_real -- --ignored --nocapture --test-threads=1 "$@"
