# syntax=docker/dockerfile:1.7
# MeetMind AI marketing website: static build served by Caddy.
FROM node:22-bookworm-slim AS build
WORKDIR /src/apps/website
COPY packages/ui /src/packages/ui
COPY apps/website/package.json apps/website/package-lock.json ./
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -s /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; \
    npm ci --no-audit --no-fund
COPY apps/website/ ./
RUN npm run build

FROM caddy:2-alpine
COPY --from=build /src/apps/website/dist /srv
COPY infrastructure/caddy/website.Caddyfile /etc/caddy/Caddyfile
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1
