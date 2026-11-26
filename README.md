# TurfLedger

A self-hosted, bilingual (**English / Spanish**), offline-first web & mobile operations platform for lawn care and landscaping businesses. Built as a single ~14 MB static Go binary embedding a React 19 + TypeScript + Tailwind v4 PWA, backed by PostgreSQL 17 and deployed release-only to a Proxmox Zero-Trust DMZ LXC behind Cloudflare Tunnel.

## Highlights
- **Grouped Per-House Route & Schedule:** Same-day recurring **Lawn Care** and **One-Off Jobs** at the same property collapse into **one House Stop Card** with whole-house reordering, battery-safe on-demand **Near Me** proximity sorting (ArcGIS US Suggest + public-domain US Census / OSM geocoding), **Rain-Day Bulk Push** with 1-tap Undo, and independent per-task Complete / Paid / Move Day / Add-Ons controls.
- **Multi-Property CRM & Bulk CSV Import:** Unlimited properties per client, high-contrast red Dog/Hazard banners, tap-to-copy gate codes, 1-tap Apple/Google Maps Navigation / Call / SMS, soft-archiving, auto-scheduling on create, CSV import with an admin **Resolution Queue**, and per-org versioned JSON backup & restore.
- **Client Ledger & Void-Only Financial Integrity:** Historical job price snapshots, lump-sum check FIFO allocation + account credits, payment breakdowns showing exact covered jobs + 1-tap photo links, void-only payments with required reason, 1-tap bilingual SMS balance reminders, and an **append-only PostgreSQL trigger-enforced `audit_logs` trail**.
- **Optional Photo Proof & Grouped Gallery:** Pure-Go JPEG/PNG/WebP pipeline that extracts EXIF orientation/timestamp/GPS, strips private EXIF tags on re-encode, generates 480px thumbnails, stores SHA-256 tamper digests, and supports both local disk and zero-dependency S3 / Cloudflare R2 (`STORAGE_DRIVER=s3`). Gallery groups Before/After yard work side-by-side by **Day → Residence → Job** with inline editing, date-range & Lawn Care/One-Off filters, and DB-enforced exclusion of `payment_proof` and `issue_damage` photos.
- **Offline Field Outbox & Idempotency:** IndexedDB mutation queue (`web/src/lib/outbox.ts`) paired with server-side `X-Idempotency-Key` replay protection so completions and payments never duplicate when cell signal drops.
- **Zero-Trust Auth & Demo Sandbox:** Argon2id passwords, hashed opaque sessions (`HttpOnly` cookie on web, Bearer on Capacitor), optional TOTP 2FA + single-use recovery codes, built-in `reset-password` & `reset-demo` CLI commands, and a nightly auto-resetting Portfolio Demo org (`DEMO_RESET_CRON`).

## Documentation
- Architecture & Schema Spec: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- Proxmox DMZ Release-Only Deployment & 3-2-1 Backups: [`docs/DEPLOY.md`](docs/DEPLOY.md)
- PWA & Capacitor Mobile Packaging: [`docs/MOBILE.md`](docs/MOBILE.md)

## Local Development
```bash
# 1. Start PostgreSQL 17 and load .env
cp .env.example .env

# 2. Build embedded React PWA
cd web && npm install && npm run build

# 3. Run Go API + embedded PWA on http://localhost:8080
cd ../api && go run ./cmd/turfledger
```

## Verification
```bash
# Frontend typecheck & production PWA build
cd web && npm run typecheck && npm run build

# Go unit, race, and real PostgreSQL 17 integration tests
cd api && go vet ./... && go test -race ./...

# Mobile-viewport Playwright E2E suite (against live server on :8080)
cd web && npm run test:e2e
```
