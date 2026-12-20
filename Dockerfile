# syntax=docker/dockerfile:1.7
# OpenMeet Assistant: one image with the API, the meeting bots (Chromium) and the web dashboard.

# ---------- web dashboard ----------
FROM node:22-bookworm-slim AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# ---------- runtime ----------
FROM python:3.12-slim-bookworm
ARG PIPER_VERSION=2023.11.14-2
ARG TARGETARCH
# "debian": Debian's maintained Chromium package (default, gets distro security updates)
# "playwright": the Chromium build pinned by Playwright (downloaded from Playwright's CDN)
ARG BROWSER=debian
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    MA_DATA_DIR=/data \
    MA_BROWSER_PROFILE_DIR=/data/browser-profiles \
    MA_FRONTEND_DIST=/app/frontend/dist \
    MA_PIPER_BINARY=/opt/piper/piper \
    MA_PIPER_VOICE=/models/piper/en_US-ljspeech-medium.onnx \
    HF_HOME=/models/hf

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl ffmpeg tini xvfb xauth fonts-noto-color-emoji \
      $([ "$BROWSER" = "debian" ] && echo chromium fonts-liberation) \
 && rm -rf /var/lib/apt/lists/*

# Piper text-to-speech (MIT; bundles espeak-ng, GPL-3.0, run as a separate program)
RUN arch="$([ "$TARGETARCH" = "arm64" ] && echo aarch64 || echo x86_64)" \
 && curl -fsSL "https://github.com/rhasspy/piper/releases/download/${PIPER_VERSION}/piper_linux_${arch}.tar.gz" | tar xz -C /opt

WORKDIR /app/backend
COPY backend/pyproject.toml ./
COPY backend/app ./app
RUN pip install ".[stt]" \
 && if [ "$BROWSER" = "playwright" ]; then playwright install --with-deps chromium && rm -rf /var/lib/apt/lists/*; fi
RUN if [ "$BROWSER" = "debian" ]; then echo "MA_BROWSER_EXECUTABLE=/usr/bin/chromium" > /app/browser.env; else : > /app/browser.env; fi

COPY --from=web /web/dist /app/frontend/dist
COPY scripts/entrypoint.sh scripts/download-models.sh /app/scripts/
RUN chmod +x /app/scripts/*.sh \
 && useradd --create-home --uid 10001 app \
 && mkdir -p /data /models && chown -R app:app /data /models /app

USER app
EXPOSE 8000
VOLUME ["/data", "/models"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s CMD curl -fsS http://127.0.0.1:8000/api/config || exit 1
ENTRYPOINT ["/usr/bin/tini", "--", "/app/scripts/entrypoint.sh"]
