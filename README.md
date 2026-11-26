# TurfLedger

Self-hosted, mobile-first operations, recurring route scheduling, client ledger bookkeeping, and proof-of-work photo platform for landscaping & lawn care owners.

See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for the complete Product Specification, Relational Schema, Offline Sync design, and Proxmox Zero-Trust DMZ deployment blueprint.

## Stack (Optimized for Low Proxmox LXC Resource Usage)
- **Backend:** Go (`chi`, `pgx/v5`, `sqlc`, `goose`) — single static binary embedding the frontend PWA (~22 MB distroless image, ~25–35 MB idle RAM)
- **Database:** PostgreSQL 17 (multi-tenant `organization_id` schema, client ledger + allocations, trigger-enforced append-only `audit_logs`)
- **Frontend:** React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + TanStack Query + Vite PWA (Capacitor-ready for iOS/Android)
- **Storage:** `ObjectStore` adapter (`LocalFSStore` by default, zero extra RAM; S3 / Cloudflare R2 ready)

## Local Development

```bash
# 1. Start PostgreSQL 17
make docker-dev-up

# 2. Copy env template
cp .env.example .env

# 3. Run Go API (applies embedded SQL migrations automatically)
export $(grep -v '^#' .env | xargs) && make dev-api

# 4. In another terminal, run Vite dev server (proxies /api -> :8080)
cd web && npm install && npm run dev
```

## Production Deployment (Release-Only via GHCR — Never Build on Server)

GitHub Actions (`.github/workflows/release.yml`) runs all tests and publishes signed multi-arch (`linux/amd64`, `linux/arm64`) distroless images to `ghcr.io/earmando29/turfledger` on every `v*.*.*` tag (and `:edge` on `main`).

On your Proxmox DMZ LXC, **never build from source** — just pull a pinned release tag:

```bash
# In your DMZ LXC deployment folder (containing docker-compose.yml + ./secrets/*)
echo "TURFLEDGER_VERSION=v0.1.0" > .env
docker compose pull app
docker compose up -d
```

## Milestones
- [x] **Milestone 1:** Monorepo skeleton, PostgreSQL schema & migrations, `sqlc`, Argon2id sessions, TOTP 2FA, CSRF/rate-limiting, `LocalFSStore`, React Vite PWA shell, hardened Docker Compose & CI.
- [x] **Milestone 2:** Clients & multi-property CRM, proximity-biased US address autocomplete, gate codes/dog hazard banners, property archiving, service catalog presets, and bilingual **English / Spanish (`EN` / `ES`)** UI.
- [x] **Milestone 3:** Rolling-horizon recurrence engine, Today's Route, drag-and-drop stop ordering, Rain-Day bulk push, and Weekly Schedule view.
- [x] **Milestone 4:** Job line items & 1-tap add-ons, `Complete` + `Paid` route buttons, battery-safe on-demand `Near Me` sorting, Rain Push preview & Undo, auto-schedule toggle on client/property creation, CSV bulk import + Resolution Queue, Client Ledger FIFO payments & void-only corrections, shareable receipts, Owner Revenue Dashboard, and per-org `.turfledger.json` backup/restore.
- [ ] **Milestone 5:** Photo evidence pipeline (EXIF extract/strip, thumbnails, SHA-256), Portfolio Gallery, IndexedDB offline outbox.
- [ ] **Milestone 6:** Seeded nightly-reset Portfolio Demo data, Capacitor iOS/Android shell, Playwright E2E suite, `restic` 3-2-1 backup scripts.
