# syntax=docker/dockerfile:1.7
# Alternative MeetMind API image on Ubuntu 24.04, for networks that reach the Ubuntu archive but not
# Debian's mirrors. Chromium comes from Playwright (BROWSER=playwright) because Ubuntu ships Chromium
# only as a snap; BROWSER=none builds an image without meeting bots (extension mode and the dashboard
# still work; set MA_BROWSER_EXECUTABLE to use a mounted browser).
#   docker build -f infrastructure/docker/api-ubuntu.Dockerfile -t meetmind-api .

FROM node:22-bookworm-slim AS dashboard
WORKDIR /src/apps/dashboard
COPY packages/ui /src/packages/ui
COPY apps/dashboard/package.json apps/dashboard/package-lock.json ./
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -s /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; \
    npm ci --no-audit --no-fund
COPY apps/dashboard/ ./
RUN npm run build

FROM ubuntu:24.04
ARG PIPER_VERSION=2023.11.14-2
# set INSTALL_PIPER=false to leave Piper out (mount your own binary at /opt/piper or use MA_TTS_BACKEND=espeak)
ARG INSTALL_PIPER=true
ARG TARGETARCH
ARG BROWSER=playwright
ENV DEBIAN_FRONTEND=noninteractive PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright VIRTUAL_ENV=/opt/venv PATH=/opt/venv/bin:$PATH \
    MA_DATA_DIR=/data MA_BROWSER_PROFILE_DIR=/data/browser-profiles MA_FRONTEND_DIST=/app/dashboard \
    MA_PIPER_BINARY=/opt/piper/piper MA_PIPER_VOICE=/models/piper/en_US-ljspeech-medium.onnx HF_HOME=/models/hf

RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-venv ca-certificates curl ffmpeg tini xvfb xauth espeak-ng \
 && rm -rf /var/lib/apt/lists/* && python3 -m venv /opt/venv

RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -s /run/secrets/extra_ca ]; then export CURL_CA_BUNDLE=/run/secrets/extra_ca; fi; \
    if [ "$INSTALL_PIPER" != "true" ]; then exit 0; fi; \
    arch="$([ "$TARGETARCH" = "arm64" ] && echo aarch64 || echo x86_64)" \
 && curl -fSL --retry 3 -o /tmp/piper.tgz "https://github.com/rhasspy/piper/releases/download/${PIPER_VERSION}/piper_linux_${arch}.tar.gz" \
 && tar xzf /tmp/piper.tgz -C /opt && rm /tmp/piper.tgz

WORKDIR /app/api
COPY services/api/pyproject.toml services/api/alembic.ini ./
COPY services/api/app ./app
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -s /run/secrets/extra_ca ]; then export PIP_CERT=/run/secrets/extra_ca; fi; \
    pip install ".[stt]" \
 && if [ "$BROWSER" = "playwright" ]; then playwright install --with-deps chromium && rm -rf /var/lib/apt/lists/*; fi \
 && : > /app/browser.env

COPY --from=dashboard /src/apps/dashboard/dist /app/dashboard
COPY infrastructure/docker/entrypoint.sh infrastructure/docker/download-models.sh /app/scripts/
RUN chmod +x /app/scripts/*.sh \
 && useradd --create-home --uid 10001 app \
 && mkdir -p /data /models && chown -R app:app /data /models /app

USER app
EXPOSE 8000
VOLUME ["/data", "/models"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD curl -fsS http://127.0.0.1:8000/api/auth/status || exit 1
ENTRYPOINT ["/usr/bin/tini", "--", "/app/scripts/entrypoint.sh"]
