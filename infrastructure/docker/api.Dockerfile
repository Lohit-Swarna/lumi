# syntax=docker/dockerfile:1.7
# MeetMind AI API image: FastAPI backend, meeting bots (Chromium) and the web dashboard.
# Build from the repository root:  docker build -f infrastructure/docker/api.Dockerfile -t meetmind-api .
#
# Behind a TLS-intercepting proxy, pass its CA:  --secret id=extra_ca,src=/path/ca.pem
# (and HTTPS_PROXY / http_proxy build args); without it nothing changes.

FROM node:22-bookworm-slim AS dashboard
WORKDIR /src/apps/dashboard
COPY packages/ui /src/packages/ui
COPY apps/dashboard/package.json apps/dashboard/package-lock.json ./
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -s /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; \
    npm ci --no-audit --no-fund
COPY apps/dashboard/ ./
RUN npm run build

FROM python:3.12-slim-bookworm
ARG PIPER_VERSION=2023.11.14-2
# set INSTALL_PIPER=false to leave Piper out (mount your own binary at /opt/piper or use MA_TTS_BACKEND=espeak)
ARG INSTALL_PIPER=true
ARG TARGETARCH
# "debian": Debian's maintained Chromium package (default; gets distro security updates)
# "playwright": Playwright's pinned Chromium build (downloaded from Playwright's CDN)
ARG BROWSER=debian
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    MA_DATA_DIR=/data \
    MA_BROWSER_PROFILE_DIR=/data/browser-profiles \
    MA_FRONTEND_DIST=/app/dashboard \
    MA_PIPER_BINARY=/opt/piper/piper \
    MA_PIPER_VOICE=/models/piper/en_US-ljspeech-medium.onnx \
    HF_HOME=/models/hf

RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -s /run/secrets/extra_ca ]; then \
      printf 'Acquire::https::CAInfo "/run/secrets/extra_ca";\n' > /etc/apt/apt.conf.d/99extra-ca; \
      sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources; fi; \
    apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl ffmpeg tini xvfb xauth espeak-ng \
      $([ "$BROWSER" = "debian" ] && echo chromium fonts-liberation fonts-noto-color-emoji) \
 && rm -rf /var/lib/apt/lists/* /etc/apt/apt.conf.d/99extra-ca

# Piper text-to-speech (MIT; bundles espeak-ng, GPL-3.0, run as a separate program)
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
 && if [ "$BROWSER" = "debian" ]; then echo "MA_BROWSER_EXECUTABLE=/usr/bin/chromium" > /app/browser.env; else : > /app/browser.env; fi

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
