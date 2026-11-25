# syntax=docker/dockerfile:1.7

# Stage 1: Build React + Vite PWA bundle
FROM node:22-alpine AS web-builder
WORKDIR /src/web
COPY web/package.json web/package-lock.json* ./
RUN npm ci
COPY web/ ./
# Emit directly into /src/api/internal/webembed/dist
RUN npm run build

# Stage 2: Build static Go binary with embedded PWA + SQL migrations
FROM golang:1.26-alpine AS api-builder
WORKDIR /src/api
COPY api/go.mod api/go.sum ./
RUN go mod download
COPY api/ ./
COPY --from=web-builder /src/api/internal/webembed/dist ./internal/webembed/dist
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/turfledger ./cmd/turfledger

# Stage 3: Minimal non-root distroless runtime (~22 MB image)
FROM gcr.io/distroless/static-debian12:nonroot
WORKDIR /
COPY --from=api-builder /out/turfledger /turfledger
EXPOSE 8080
USER 65532:65532
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD ["/turfledger", "healthcheck"]
ENTRYPOINT ["/turfledger"]
