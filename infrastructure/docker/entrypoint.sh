#!/bin/sh
set -e

# browser chosen at build time (Debian's chromium or Playwright's), unless overridden
if [ -z "${MA_BROWSER_EXECUTABLE:-}" ] && [ -s /app/browser.env ]; then
  export $(cat /app/browser.env)
fi

# Meeting sites treat real (headed) browsers best; run one on a virtual display.
if [ "${MA_BROWSER_HEADLESS:-true}" = "false" ] && [ -z "${DISPLAY:-}" ]; then
  Xvfb :99 -screen 0 1280x800x24 -nolisten tcp >/tmp/xvfb.log 2>&1 &
  export DISPLAY=:99
fi

if [ "${MA_DOWNLOAD_MODELS:-true}" = "true" ]; then
  /app/scripts/download-models.sh || echo "warning: model download failed; voice replies need a Piper voice in /models/piper"
fi

exec uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-8000}" --proxy-headers --forwarded-allow-ips="*"
