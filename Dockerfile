# syntax=docker/dockerfile:1.10
FROM node:26-alpine AS build
WORKDIR /src
COPY package.json package-lock.json .npmrc ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY apps/updater/package.json apps/updater/
RUN npm ci --ignore-scripts --no-audit
COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
RUN npm run build -w @vaeom/web && npm run build -w @vaeom/server && mkdir -p /out/data

FROM gcr.io/distroless/nodejs26-debian13:nonroot
ARG VERSION=0.0.0-dev
ARG REVISION=unknown
LABEL org.opencontainers.image.title="Vaeom Task Manager" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.source="https://github.com/DRACORIX/task_manager"
ENV NODE_ENV=production APP_VERSION=${VERSION} DATA_DIR=/data WEB_DIR=/app/web PORT=8080
WORKDIR /app
COPY --from=build /src/apps/server/dist/ /app/
COPY --from=build /src/apps/web/dist/ /app/web/
COPY --from=build --chown=65532:65532 /out/data /data
USER 65532:65532
EXPOSE 8080
VOLUME ["/data"]
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 CMD ["/nodejs/bin/node", "/app/healthcheck.mjs"]
CMD ["/app/server.mjs"]
