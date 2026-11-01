# syntax=docker/dockerfile:1
# WebOS 映像：Gateway、service-manager 與全部受管的 Go 服務（process 驅動）共用一個映像，
# 由 compose.yaml 以不同指令啟動。多架構：`docker buildx build --platform linux/arm64,linux/amd64 .`
#
# RUNTIME_BASE 決定最終映像的基底：
#   debian:bookworm-slim（預設，約 120 MB）  不含 kicad-cli；eda.export 任務會回報「找不到 kicad-cli」。
#   kicad/kicad:10.0.8                       內含 kicad-cli，eda-service 可直接使用（映像約 3.5 GB）。
ARG GO_VERSION=1.26
ARG NODE_VERSION=24
ARG RUNTIME_BASE=debian:bookworm-slim

FROM golang:${GO_VERSION}-bookworm AS gobuild
WORKDIR /src
ENV CGO_ENABLED=0
COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY cmd ./cmd
COPY internal ./internal
ARG TARGETOS
ARG TARGETARCH
ARG VERSION=dev
ARG COMMIT=unknown
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    GOOS=${TARGETOS} GOARCH=${TARGETARCH} go build -trimpath -ldflags "-s -w -X webos/internal/version.Version=${VERSION} -X webos/internal/version.Commit=${COMMIT}" -o /out/ ./cmd/...

FROM node:${NODE_VERSION}-bookworm-slim AS webbuild
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY web ./
RUN npm run build

FROM ${RUNTIME_BASE} AS runtime
USER root
# git-service（Phase 21）呼叫系統的 git 與 ssh；憑證與私鑰不在映像內。
RUN apt-get update && apt-get install -y --no-install-recommends git openssh-client ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=gobuild /out /app/bin
COPY --from=webbuild /web/dist /app/web
COPY services /app/services
# service-manager 要求 services 目錄與 exec 不可被一般使用者寫入。
RUN chmod -R go-w,a+rX /app
ENV HOME=/tmp \
    WEBOS_DATA_DIR=/data \
    WEBOS_WEB_DIR=/app/web \
    WEBOS_BIN_DIR=/app/bin \
    WEBOS_SERVICES_DIR=/app/services \
    WEBOS_GATEWAY_LISTEN=0.0.0.0:3056
USER 1000:1000
WORKDIR /data
EXPOSE 3056
CMD ["/app/bin/gateway"]
