# syntax=docker/dockerfile:1.7

# Stage 1: Build platform-independent React + Vite PWA natively on BUILDPLATFORM (no QEMU!)
FROM --platform=$BUILDPLATFORM node:22-alpine AS web-builder
ARG APP_VERSION=v1.0.2
ENV APP_VERSION=${APP_VERSION}
WORKDIR /src/web
COPY web/package.json web/package-lock.json* ./
RUN npm ci
COPY web/ ./
RUN npm run build

# Stage 2: Cross-compile static Go binary natively on BUILDPLATFORM for TARGETOS/TARGETARCH
FROM --platform=$BUILDPLATFORM golang:1.26-alpine AS api-builder
ARG TARGETOS
ARG TARGETARCH
ARG APP_VERSION=v1.0.2
WORKDIR /src/api
COPY api/go.mod api/go.sum ./
RUN go mod download
COPY api/ ./
COPY --from=web-builder /src/api/internal/webembed/dist ./internal/webembed/dist
RUN CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} go build -trimpath -ldflags="-s -w -X github.com/peanutdevs/turfledger/api/internal/version.Value=${APP_VERSION}" -o /out/turfledger ./cmd/turfledger

# Stage 3: Minimal non-root distroless runtime (~22 MB image)
FROM gcr.io/distroless/static-debian12:nonroot
WORKDIR /
COPY --from=api-builder /out/turfledger /turfledger
EXPOSE 8080
USER 65532:65532
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD ["/turfledger", "healthcheck"]
ENTRYPOINT ["/turfledger"]
