# TurfLedger — Product Specification & Systems Architecture Plan

> **Working Name:** **TurfLedger** *(placeholder—rename freely)*  
> **Role:** Self-hosted, mobile-first operations, scheduling, ledger bookkeeping, and proof-of-work platform for landscaping & lawn care owners.  
> **Deployment Target:** Isolated Proxmox Zero-Trust DMZ LXC (`*.peanutdevs.com` via Cloudflare Tunnel) using Docker Compose.

---

## 1. Executive Summary & Locked Decisions

Every architectural choice below optimizes for **real-world field usability (glare, gloves, spotty LTE)**, **airtight financial/dispute integrity**, **minimal Proxmox LXC RAM/CPU footprint**, and **high portfolio engineering signal**.

| Dimension | Locked Decision | Why It Wins |
| :--- | :--- | :--- |
| **Tenancy** | Multi-tenant relational schema (`organization_id` on all tenant tables) with single-org UX + nightly-reset **Portfolio Demo** org | Demonstrates production SaaS isolation & lets recruiters test live without risking real business data. |
| **Bookkeeping** | **Client Ledger** (`jobs` + `job_line_items` create charges; standalone `payments` allocate across 1+ jobs via `payment_allocations`) | Cleanly handles lump-sum checks for 3 cuts, partial cash payments, running balances, and client credits. |
| **Financial Integrity** | **Void-only payments** (never hard-deleted), check/reference numbers, optional org tax rate (default `0%`), immutable Postgres-enforced `audit_logs` | Eliminates silent tampering and gives airtight proof in "I already paid" or "you missed Tuesday" disputes. |
| **Scheduling** | Rolling-horizon job generation (`service_schedules` → `jobs`) + **manual stop ordering** (`#1, #2, #3`) + **instance-only rain push** | Matches how landscapers actually drive routes; editing prices or pushing rain days never corrupts history or drifts next week's anchor. |
| **Media Proof** | Categorized uploads (`before`, `after`, `issue_damage`, `payment_proof`), EXIF extracted to DB then stripped on re-encode, SHA-256 hash, `Portfolio` star flag | Proves time/location in disputes without leaking GPS/metadata or accidentally exposing check photos in a portfolio gallery. |
| **Offline UX** | **Offline-resilient**: Service Worker + IndexedDB cache of Today's Route + retryable Outbox queue with API `X-Idempotency-Key` | Survives backyard dead zones without the massive complexity of a full CRDT/bi-directional SQLite sync engine. |
| **Localization (i18n)** | **Bilingual English & Spanish (`EN` / `ES`)** built-in from MVP (type-safe dictionary, browser auto-detect + 1-tap switcher) | Matches the primary US lawn-care owner & crew demographic with zero extra runtime bloat. |
| **Tech Stack** | **Go** (`chi`, `sqlc`, `pgx/v5`, `goose`) + **React + TypeScript + Vite PWA** + **Capacitor** (iOS/Android) + **PostgreSQL 17** | Total app+DB RAM sits around **180–260 MB** in a DMZ LXC; single Go binary handles API, static SPA, and image resizing natively. |
| **Media Storage** | Go `ObjectStore` interface: **LocalFS volume** in MVP (`0` extra RAM) + drop-in **S3 / Cloudflare R2** adapter via env vars | Avoids running a 300+ MB MinIO container on a small LXC while keeping S3/R2 migration a zero-code env flip. |
| **Auth** | Email + Password (**Argon2id**), opaque hashed sessions (`HttpOnly` cookie on web, Keychain Bearer on Capacitor), optional **TOTP 2FA**, 1-click **Live Demo** | Independent of LAN SSO, secure on the public internet, and frictionless for portfolio visitors. |

---

## 2. Product Roadmap: MVP vs. Phase 2

### MVP Scope (v1.0 — Owner-First, Production & Portfolio Ready)
- **Auth & Demo Sandbox:** Email/password login, optional TOTP 2FA, session management, and a 1-click "Try Live Demo" button backed by a realistic landscaping dataset that auto-resets daily at 03:00 UTC.
- **Clients & Multi-Property CRM:** Client contacts, structured billing preference dropdown, running ledger balance; multiple properties per client with proximity-biased US address autocomplete, automatic public-domain US Census lat/lng geocoding, gate codes, dog/hazard warning banners, standard cut rate, default service day, `active`/`paused`/`archived` lifecycle, and an **auto-schedule toggle** on creation.
- **CSV Bulk Import & Resolution Queue:** Upload client/property spreadsheets with a downloadable template; clean rows import immediately while incomplete/unverified rows land in an admin **Resolution Queue** (`import_resolution_items`) to fix with live autocomplete.
- **Per-Org Data Portability:** Versioned `.turfledger.json` backup export & idempotent restore scoped strictly to the logged-in owner's organization (no passwords/sessions exposed).
- **Bilingual UI (English & Spanish):** Full `EN` / `ES` interface with browser auto-detection, persistent preference, and a 1-tap language toggle on login and every app screen.
- **Service Catalog & Job Line Items:** Reusable add-on presets (e.g., Hedge Trim, Leaf Bagging, Bed Weeding) plus auto-populated default cut line items with **immutable price snapshots** per job.
- **Recurring Schedules & Daily Route:** Weekly, biweekly, custom N-day, and one-off jobs; rolling-horizon materialization; Today's Route & This Week views; drag-and-drop & thumb-arrow stop ordering; **on-demand battery-safe "Near Me" pull-to-top** (one-shot GPS on user tap); **1-tap `Complete` + `Paid` buttons** on route cards; **Rain-Day Bulk Push with affected-house preview & 1-tap Undo** (collapsible affected-house list).
- **Field Quick Actions (Zero Paid APIs):** 1-tap **Navigate** (deep links to Apple Maps / Google Maps), 1-tap **Call / SMS**, and 1-tap **Share Receipt Summary** (Web Share API / clipboard formatted text).
- **Client Ledger & Payments:** Record `Cash`, `Check` (with check #), `Zelle`, `Venmo`, `Card`, `Other` payments; auto-FIFO or manual allocation across 1+ unpaid jobs; partial payments & unallocated credits; **void-only** corrections with required reason.
- **Proof-of-Work & Payment Media:** Camera/gallery capture, categorized photos, client/server resizing & thumbnails, EXIF extraction + privacy stripping, SHA-256 digest, and a filtered **Portfolio Gallery** (strictly excluding `payment_proof` and `issue_damage`).
- **Immutable Audit Trail:** Timeline view per client, job, and payment showing actor, timestamp, before/after diff, and notes.
- **Owner Dashboard:** Today's progress (stops done/remaining), weekly/monthly collected revenue vs. billed revenue, and an **Outstanding Balances (Aging)** list.
- **Offline-Resilient PWA + Capacitor Ready:** Cached Today's Route, offline status/payment/photo outbox queue with idempotent sync indicator, and Capacitor iOS/Android shell configuration.

### Phase 2 Roadmap (Architected For Now, Built Next)
1. **Crew Member Role & Dispatch:** Assign routes/jobs to crew members; crew sees only assigned jobs and cannot see client balances or void payments (already supported by `org_memberships.role` and `jobs.assigned_user_id`).
2. **Client Portal (Read-Only → Self-Serve Payments):** Magic-link or account login for clients to view completed cut history, `before`/`after` photos (never `payment_proof` or internal hazard notes), statements, and pay via Stripe/ACH.
3. **Exports & Financial Reporting:** Branded **Client Statement / Receipt PDFs**, accountant-ready **CSV exports** (jobs, charges, payments), and **Expense Tracking** (fuel, dump fees, mower maintenance) for Net Profit reporting.
4. **Estimates / Quotes Pipeline:** Draft multi-line quotes for big cleanup/mulch jobs and convert approved quotes directly into scheduled jobs.
5. **Passkeys (WebAuthn) & App Store Publishing:** FaceID/TouchID web sign-in and full App Store / Play Store distribution builds via Capacitor.

---

## 3. Platform & Tech Stack Trade-Off Analysis

### 3.1 Mobile Strategy Comparison (Web + Native iOS/Android)

| Criteria | **PWA + Capacitor (Recommended)** | **React Native (Expo) + Expo Web** | **Flutter (iOS/Android/Web)** |
| :--- | :--- | :--- | :--- |
| **Solo Maintainability** | **Highest.** One standard React + Tailwind codebase serves desktop web, mobile PWA, iOS, and Android. | Medium-High. Web parity (tables, printing, CSS, drag-and-drop) often requires platform-specific shims. | Medium. Great mobile DX, but Dart separates you from the web ecosystem and Flutter Web feels non-native on desktop browsers. |
| **Camera, GPS & Storage** | Excellent via Capacitor official plugins (`@capacitor/camera`, `@capacitor/geolocation`, `@capacitor/preferences` / Keychain). | Excellent native access via Expo SDK. | Excellent native access. |
| **Offline-Resilient Field UX** | Native Service Worker + IndexedDB on web; seamlessly upgrades to Capacitor SQLite/Filesystem when packaged. | Strong on mobile, clunky on Expo Web. | Strong on mobile, weak/heavy on Web. |
| **Self-Hosted Web Experience** | **Instant, lightweight (~150 KB gzipped), SEO/URL-friendly, works in Safari/Chrome immediately** with zero App Store gatekeeping. | Expo Web bundles are heavier and less ergonomic for desktop bookkeeping/admin workflows. | CanvasKit/Wasm initial payload (~2–4 MB) hurts spotty-LTE first load; poor text selection/browser UX. |
| **Portfolio Value** | Shows pragmatic full-stack + PWA + native hybrid judgment—very aligned with modern SaaS product engineering. | Strong if targeting dedicated mobile-engineer roles. | Strong if targeting Flutter-specific roles. |

> [!TIP]
> **Architectural Boundary for Capacitor Readiness:** Keep all device integrations behind a thin `src/lib/platform/` adapter (`pickPhoto()`, `getCurrentLocation()`, `openMapsNavigation()`, `shareText()`, `tokenStore`). On web, they use standard Browser APIs; when running inside Capacitor (`Capacitor.isNativePlatform()`), they transparently call native iOS/Android plugins without touching any UI component.

### 3.2 Backend & Proxmox LXC Resource Budget

Why **Go + React Vite SPA + PostgreSQL** beats heavier Node/Next.js or MinIO stacks in a self-hosted DMZ LXC:

| Component | Stack Choice | Idle RAM | Peak RAM (Photo Upload) | Container Image Size |
| :--- | :--- | :--- | :--- | :--- |
| **API + Static SPA + Image Worker** | **Go 1.24+** (`chi`, `sqlc`, `pgx/v5`, `goose`, `disintegration/imaging` + WebP/JPEG encoder) | **20–35 MB** | **65–110 MB** | **~22 MB** (`distroless/static:nonroot`) |
| **Database** | **PostgreSQL 17 Alpine** (tuned `shared_buffers=64MB`, `work_mem=4MB`) | **70–110 MB** | **140–180 MB** | **~250 MB** |
| **Media Storage** | **LocalFS Volume** behind `ObjectStore` interface (swap to Cloudflare R2 via env) | **0 MB** | **0 MB** | **0 MB** |
| **Reverse Proxy / Tunnel** | **Cloudflared** (or host-level tunnel) | **25–40 MB** | **45 MB** | **~50 MB** |
| **Total Stack Footprint** | **2–3 lightweight containers** | **~115–185 MB** | **~250–335 MB** | **~320 MB total** |

*Compare that to Next.js SSR + Node API + Redis + MinIO + Postgres, which easily idles at **900 MB – 1.5 GB RAM** before a single user logs in.*

### 3.3 Exact Technology Picks
- **Backend (Go):**
  - Router/Middleware: `go-chi/chi/v5` (idiomatic `net/http`, zero reflection magic)
  - Database: `jackc/pgx/v5` + **`sqlc`** (write real PostgreSQL SQL, generate 100% type-safe Go code—no bloated ORM surprises)
  - Migrations: `pressly/goose/v3` (embedded SQL migrations run automatically or via CLI flag on startup)
  - Auth & Crypto: `golang.org/x/crypto/argon2` (Argon2id), `pquerna/otp` (TOTP 2FA), `crypto/rand` opaque session tokens
  - Media Processing: `rwcarlsen/goexif` (EXIF parse) + `disintegration/imaging` / `chai2010/webp` (auto-orient, resize, strip EXIF via re-encode)
  - Validation & Logging: `log/slog` (structured JSON logs), explicit request DTO validators, in-memory token bucket rate limiter (`golang.org/x/time/rate`)
- **Frontend (TypeScript):**
  - Core: **React 19 + TypeScript + Vite 6 + Tailwind CSS v4**
  - Routing & Server State: **TanStack Router** (type-safe routes) + **TanStack Query v5** (caching, optimistic updates, offline persistence)
  - Local Storage & Outbox: **Dexie.js** (clean typed IndexedDB wrapper for cached routes & queued offline mutations/blobs)
  - PWA & Native Packaging: `vite-plugin-pwa` (Workbox precaching) + **Capacitor 7**
  - UI Primitives: Accessible headless components (**Radix UI** / **shadcn/ui** customized for high-contrast outdoor legibility)

---

## 4. System Architecture & Offline-Resilient Sync

### 4.1 High-Level Deployment & Component Topology

```mermaid
flowchart LR
    subgraph Clients["Field & Desktop Clients"]
        PWA["Mobile PWA / Desktop Web\n(React + Service Worker + IndexedDB)"]
        Cap["iOS / Android Native App\n(Capacitor Shell + Keychain)"]
    end

    subgraph Edge["Cloudflare Edge"]
        CF["Cloudflare Zero Trust\n(TLS + WAF + Tunnel)"]
    end

    subgraph DMZ["Proxmox DMZ LXC (Isolated VLAN, Docker Compose)"]
        Tunnel["cloudflared\n(outbound-only tunnel)"]
        subgraph App["turfledger-app (Go Binary, non-root, read-only rootfs)"]
            SPA["Embedded Static SPA"]
            API["REST API + Auth + Rate Limiter"]
            Sched["Horizon Schedule Generator\n& Nightly Demo Resetter"]
            Img["Image Pipeline\n(EXIF Extract -> Strip -> Thumb)"]
            StoreIface["ObjectStore Interface"]
        end
        PG["PostgreSQL 17\n(Internal Docker Network Only)"]
        MediaVol[("Docker Volume:\n/data/media")]
    end

    subgraph OptionalCloud["Optional Offload / 3-2-1 Backup"]
        R2["Cloudflare R2 / S3\n(Optional Storage Adapter)"]
        Restic["Encrypted Restic Backup\n(PG Dump + Media)"]
    end

    PWA --> CF
    Cap --> CF
    CF --> Tunnel
    Tunnel --> API
    Tunnel --> SPA
    API --> PG
    Sched --> PG
    API --> Img
    Img --> StoreIface
    StoreIface -->|"Default (MVP)"| MediaVol
    StoreIface -.->|"Env Flip (Optional)"| R2
    PG -.-> Restic
    MediaVol -.-> Restic
```

### 4.2 Offline-Resilient Outbox & Idempotency Flow

When the owner finishes mowing a yard in a 0-bar cul-de-sac, the UI never blocks or loses their tap/photo:

```mermaid
sequenceDiagram
    participant Owner as Owner (Backyard, No LTE)
    participant UI as React PWA + TanStack Query
    participant IDB as IndexedDB Outbox
    participant API as Go API (/api/v1)
    participant DB as PostgreSQL + ObjectStore

    Owner->>UI: Tap "Complete Job" + Snap After Photo
    UI->>UI: Generate client UUID (X-Idempotency-Key)
    UI->>UI: Optimistically mark Job Completed in Today's Route
    UI->>IDB: Persist mutation + compressed photo Blob in Outbox
    Note over UI,IDB: Status badge shows "Saved offline (1 pending)"

    Note over Owner,API: Owner drives 2 blocks -> LTE returns (online event)
    IDB->>API: POST /api/v1/jobs/{id}/complete + X-Idempotency-Key
    API->>DB: BEGIN TX -> Check idempotency_keys -> Update job + Insert audit_log -> Save key -> COMMIT
    API-->>IDB: 200 OK (Job + Audit state)
    IDB->>API: POST /api/v1/jobs/{id}/media (multipart + X-Idempotency-Key)
    API->>DB: Extract EXIF -> Strip/Resize -> Write ObjectStore -> Insert media_attachments + audit_log
    API-->>IDB: 201 Created
    IDB->>UI: Remove from Outbox + Invalidate TanStack Query caches
    Note over UI: Status badge clears ("All synced")
```

> [!IMPORTANT]
> **Why Idempotency Keys Are Mandatory:** Mobile LTE often drops *after* the server commits a request but *before* the HTTP 200 reaches the phone. Every write endpoint (`POST`/`PATCH`) accepts `X-Idempotency-Key` (UUID v4) scoped to `(organization_id, user_id, key)`. If a retry arrives within 24 hours, PostgreSQL returns the original cached response payload instead of double-charging a job or double-recording a \$150 payment.

---

## 5. Relational Database Schema (PostgreSQL 17)

### 5.1 Entity-Relationship Overview

```mermaid
erDiagram
    organizations ||--o{ org_memberships : "has"
    users ||--o{ org_memberships : "belongs_to"
    organizations ||--o{ clients : "owns"
    clients ||--o{ properties : "has"
    organizations ||--o{ service_catalog : "defines"
    properties ||--o{ service_schedules : "governed_by"
    service_schedules ||--o{ jobs : "materializes"
    properties ||--o{ jobs : "serviced_at"
    jobs ||--o{ job_line_items : "itemized_by"
    clients ||--o{ payments : "makes"
    payments ||--o{ payment_allocations : "splits_via"
    jobs ||--o{ payment_allocations : "settled_by"
    jobs ||--o{ media_attachments : "evidenced_by"
    payments ||--o{ media_attachments : "receipted_by"
    organizations ||--o{ audit_logs : "records"
```

### 5.2 Core DDL Blueprint

All monetary amounts use **`BIGINT` minor units (cents)**. All timestamps use **`TIMESTAMPTZ` (UTC)**. All tenant tables carry **`organization_id`** and composite indexes starting with `organization_id`.

```sql
-- ============================================================
-- 1. TENANCY, AUTH & RBAC (Crew & Client Portal Ready)
-- ============================================================
CREATE TABLE organizations (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name                TEXT NOT NULL,
    slug                TEXT NOT NULL UNIQUE,
    timezone            TEXT NOT NULL DEFAULT 'America/Chicago',
    default_tax_bps     INTEGER NOT NULL DEFAULT 0 CHECK (default_tax_bps BETWEEN 0 AND 2500), -- 825 = 8.25%
    is_demo             BOOLEAN NOT NULL DEFAULT FALSE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE users (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email               TEXT NOT NULL UNIQUE,
    password_hash       TEXT NOT NULL, -- Argon2id PHC string
    full_name           TEXT NOT NULL,
    phone               TEXT,
    totp_secret_enc     BYTEA,         -- AES-GCM encrypted TOTP seed (NULL if disabled)
    totp_enabled        BOOLEAN NOT NULL DEFAULT FALSE,
    is_active           BOOLEAN NOT NULL DEFAULT TRUE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Future-proof RBAC: MVP uses 'owner'; Phase 2 activates 'crew' and 'client'
CREATE TYPE org_role AS ENUM ('owner', 'admin', 'crew', 'client');

CREATE TABLE org_memberships (
    organization_id     UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role                org_role NOT NULL,
    client_id           UUID, -- Populated in Phase 2 when role = 'client'
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (organization_id, user_id)
);

CREATE TABLE sessions (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    organization_id     UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    token_hash          BYTEA NOT NULL UNIQUE, -- SHA-256 of opaque 32-byte token
    device_label        TEXT,
    ip_address          INET,
    expires_at          TIMESTAMPTZ NOT NULL,
    revoked_at          TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_sessions_user_active ON sessions (user_id) WHERE revoked_at IS NULL;

-- ============================================================
-- 2. CRM: CLIENTS, MULTI-PROPERTIES & SERVICE CATALOG
-- ============================================================
CREATE TYPE contact_method AS ENUM ('sms', 'call', 'email');
CREATE TYPE property_status AS ENUM ('active', 'paused', 'archived');

CREATE TABLE clients (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    full_name           TEXT NOT NULL,
    company_name        TEXT,
    phone               TEXT,
    email               TEXT,
    preferred_contact   contact_method NOT NULL DEFAULT 'sms',
    billing_notes       TEXT,
    is_archived         BOOLEAN NOT NULL DEFAULT FALSE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_clients_org_name ON clients (organization_id, full_name);

CREATE TABLE properties (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    client_id           UUID NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
    label               TEXT, -- e.g. "Main Residence", "Rental #2"
    address_line1       TEXT NOT NULL,
    address_line2       TEXT,
    city                TEXT NOT NULL,
    state               TEXT NOT NULL,
    postal_code         TEXT NOT NULL,
    lat                 DOUBLE PRECISION,
    lng                 DOUBLE PRECISION,
    gate_code           TEXT,
    has_dog_warning     BOOLEAN NOT NULL DEFAULT FALSE,
    hazard_notes        TEXT, -- Shown as high-contrast banner in Today's Route
    service_notes       TEXT, -- e.g. "Bag clippings in back yard, blow patio"
    default_rate_cents  BIGINT NOT NULL CHECK (default_rate_cents >= 0),
    default_service_day SMALLINT CHECK (default_service_day BETWEEN 0 AND 6), -- 0=Sun..6=Sat
    default_route_order INTEGER NOT NULL DEFAULT 1000,
    status              property_status NOT NULL DEFAULT 'active',
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_properties_org_client ON properties (organization_id, client_id);
CREATE INDEX idx_properties_org_status ON properties (organization_id, status);

CREATE TABLE service_catalog (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name                TEXT NOT NULL, -- e.g. "Hedge Trimming", "Leaf Bagging"
    default_price_cents BIGINT NOT NULL CHECK (default_price_cents >= 0),
    is_taxable          BOOLEAN NOT NULL DEFAULT TRUE,
    is_active           BOOLEAN NOT NULL DEFAULT TRUE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- 3. RECURRING SCHEDULES, JOBS & HISTORICAL PRICE SNAPSHOTS
-- ============================================================
CREATE TYPE recurrence_kind AS ENUM ('weekly', 'biweekly', 'every_n_days', 'monthly');
CREATE TYPE job_status AS ENUM ('scheduled', 'completed', 'skipped', 'cancelled', 'rescheduled');

CREATE TABLE service_schedules (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    property_id         UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    title               TEXT NOT NULL DEFAULT 'Standard Lawn Service',
    recurrence_kind     recurrence_kind NOT NULL,
    interval_days       INTEGER CHECK (interval_days IS NULL OR interval_days > 0), -- Used for every_n_days
    day_of_week         SMALLINT CHECK (day_of_week BETWEEN 0 AND 6),
    anchor_date         DATE NOT NULL, -- Locks biweekly parity (even/odd weeks)
    price_override_cents BIGINT CHECK (price_override_cents IS NULL OR price_override_cents >= 0),
    is_active           BOOLEAN NOT NULL DEFAULT TRUE,
    paused_until        DATE,
    effective_until     DATE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_schedules_org_active ON service_schedules (organization_id, is_active);

CREATE TABLE jobs (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id       UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    client_id             UUID NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
    property_id           UUID NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
    schedule_id           UUID REFERENCES service_schedules(id) ON DELETE SET NULL, -- NULL = one-off job
    assigned_user_id      UUID REFERENCES users(id) ON DELETE SET NULL,             -- Phase 2 crew assignment
    original_anchor_date  DATE, -- Preserved across rain pushes to prevent duplicate generation
    scheduled_date        DATE NOT NULL,
    route_order           INTEGER NOT NULL DEFAULT 1000,
    status                job_status NOT NULL DEFAULT 'scheduled',
    is_waived             BOOLEAN NOT NULL DEFAULT FALSE, -- Completed/cancelled with $0 owed
    -- Historical Financial Snapshots (frozen on completion, derived from line items)
    subtotal_cents        BIGINT NOT NULL DEFAULT 0 CHECK (subtotal_cents >= 0),
    tax_rate_bps          INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_bps BETWEEN 0 AND 2500),
    tax_cents             BIGINT NOT NULL DEFAULT 0 CHECK (tax_cents >= 0),
    total_cents           BIGINT NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
    completion_notes      TEXT,
    completed_at          TIMESTAMPTZ,
    completed_by_user_id  UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Deterministic idempotent schedule materialization!
    CONSTRAINT uq_jobs_schedule_anchor UNIQUE (schedule_id, original_anchor_date)
);
CREATE INDEX idx_jobs_org_date_route ON jobs (organization_id, scheduled_date, route_order);
CREATE INDEX idx_jobs_org_client ON jobs (organization_id, client_id, scheduled_date DESC);

CREATE TABLE job_line_items (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    job_id              UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    catalog_item_id     UUID REFERENCES service_catalog(id) ON DELETE SET NULL,
    description         TEXT NOT NULL,
    quantity            NUMERIC(10, 2) NOT NULL DEFAULT 1.00 CHECK (quantity > 0),
    unit_price_cents    BIGINT NOT NULL CHECK (unit_price_cents >= 0), -- Snapshot! Never joined dynamically
    line_total_cents    BIGINT NOT NULL CHECK (line_total_cents >= 0),
    is_taxable          BOOLEAN NOT NULL DEFAULT TRUE,
    sort_order          INTEGER NOT NULL DEFAULT 0,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_job_line_items_job ON job_line_items (job_id, sort_order);

-- ============================================================
-- 4. CLIENT LEDGER: PAYMENTS & ALLOCATIONS (Void-Only)
-- ============================================================
CREATE TYPE payment_method AS ENUM ('cash', 'check', 'zelle', 'venmo', 'card', 'other');
CREATE TYPE payment_status AS ENUM ('posted', 'voided');

CREATE TABLE payments (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    client_id           UUID NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
    amount_cents        BIGINT NOT NULL CHECK (amount_cents > 0),
    method              payment_method NOT NULL,
    reference_number    TEXT, -- Check #1042, Zelle confirmation, etc.
    received_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    notes               TEXT,
    status              payment_status NOT NULL DEFAULT 'posted',
    voided_at           TIMESTAMPTZ,
    voided_by_user_id   UUID REFERENCES users(id) ON DELETE SET NULL,
    void_reason         TEXT,
    recorded_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_void_metadata CHECK (
        (status = 'posted' AND voided_at IS NULL) OR
        (status = 'voided' AND voided_at IS NOT NULL AND void_reason IS NOT NULL)
    )
);
CREATE INDEX idx_payments_org_client ON payments (organization_id, client_id, received_at DESC);

CREATE TABLE payment_allocations (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    payment_id          UUID NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
    job_id              UUID NOT NULL REFERENCES jobs(id) ON DELETE RESTRICT,
    amount_cents        BIGINT NOT NULL CHECK (amount_cents > 0),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_payment_job_alloc UNIQUE (payment_id, job_id)
);
CREATE INDEX idx_allocations_job ON payment_allocations (job_id);
CREATE INDEX idx_allocations_payment ON payment_allocations (payment_id);

-- Computed billing view: always consistent with voided payments & allocations
CREATE VIEW v_job_billing AS
SELECT
    j.id AS job_id,
    j.organization_id,
    j.client_id,
    j.status AS job_status,
    j.is_waived,
    CASE WHEN j.status = 'completed' AND NOT j.is_waived THEN j.total_cents ELSE 0 END AS billable_cents,
    COALESCE(SUM(pa.amount_cents) FILTER (WHERE p.status = 'posted'), 0) AS paid_cents,
    GREATEST(
        (CASE WHEN j.status = 'completed' AND NOT j.is_waived THEN j.total_cents ELSE 0 END)
        - COALESCE(SUM(pa.amount_cents) FILTER (WHERE p.status = 'posted'), 0),
        0
    ) AS balance_due_cents,
    CASE
        WHEN j.is_waived OR j.status IN ('cancelled', 'skipped') THEN 'waived'
        WHEN j.status <> 'completed' THEN 'unbilled'
        WHEN j.total_cents = 0 THEN 'paid'
        WHEN COALESCE(SUM(pa.amount_cents) FILTER (WHERE p.status = 'posted'), 0) >= j.total_cents THEN 'paid'
        WHEN COALESCE(SUM(pa.amount_cents) FILTER (WHERE p.status = 'posted'), 0) > 0 THEN 'partial'
        ELSE 'unpaid'
    END AS payment_state
FROM jobs j
LEFT JOIN payment_allocations pa ON pa.job_id = j.id
LEFT JOIN payments p ON p.id = pa.payment_id
GROUP BY j.id;

-- ============================================================
-- 5. MEDIA EVIDENCE & PORTFOLIO GALLERY
-- ============================================================
CREATE TYPE media_category AS ENUM ('before', 'after', 'issue_damage', 'payment_proof');

CREATE TABLE media_attachments (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id       UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    job_id                UUID REFERENCES jobs(id) ON DELETE SET NULL,
    payment_id            UUID REFERENCES payments(id) ON DELETE SET NULL,
    property_id           UUID REFERENCES properties(id) ON DELETE SET NULL,
    category              media_category NOT NULL,
    is_portfolio_featured BOOLEAN NOT NULL DEFAULT FALSE,
    storage_key           TEXT NOT NULL UNIQUE,
    thumb_key             TEXT NOT NULL UNIQUE,
    mime_type             TEXT NOT NULL,
    size_bytes            BIGINT NOT NULL CHECK (size_bytes > 0),
    sha256_hex            TEXT NOT NULL, -- Tamper-evidence digest of stored file
    captured_at           TIMESTAMPTZ,   -- Extracted from EXIF or upload time
    gps_lat               DOUBLE PRECISION,
    gps_lng               DOUBLE PRECISION,
    caption               TEXT,
    uploaded_by_user_id   UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    deleted_at            TIMESTAMPTZ,   -- Soft-delete preserves dispute references
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_media_target CHECK (job_id IS NOT NULL OR payment_id IS NOT NULL),
    -- Guardrail: Check/cash proof or damage photos can NEVER leak into Portfolio Gallery
    CONSTRAINT chk_portfolio_safe CHECK (
        NOT is_portfolio_featured OR category IN ('before', 'after')
    )
);
CREATE INDEX idx_media_job ON media_attachments (organization_id, job_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_media_portfolio ON media_attachments (organization_id, created_at DESC)
    WHERE is_portfolio_featured = TRUE AND deleted_at IS NULL;

-- ============================================================
-- 6. IMMUTABLE AUDIT TRAIL & IDEMPOTENCY
-- ============================================================
CREATE TABLE audit_logs (
    id                  BIGSERIAL PRIMARY KEY,
    organization_id     UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    actor_user_id       UUID REFERENCES users(id) ON DELETE SET NULL,
    actor_role          TEXT NOT NULL,
    entity_type         TEXT NOT NULL, -- 'client', 'property', 'schedule', 'job', 'payment', 'media'
    entity_id           UUID NOT NULL,
    action              TEXT NOT NULL, -- 'job.completed', 'payment.recorded', 'payment.voided', 'route.rain_push'
    before_state        JSONB,
    after_state         JSONB,
    note                TEXT,
    ip_address          INET,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_org_entity ON audit_logs (organization_id, entity_type, entity_id, created_at DESC);
CREATE INDEX idx_audit_org_time ON audit_logs (organization_id, created_at DESC);

-- Database-level immutability enforcement (append-only!)
CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'audit_logs is append-only; UPDATE and DELETE are forbidden';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_audit_logs_immutable
    BEFORE UPDATE OR DELETE ON audit_logs
    FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();

CREATE TABLE idempotency_keys (
    organization_id     UUID NOT NULL,
    user_id             UUID NOT NULL,
    key                 UUID NOT NULL,
    request_hash        TEXT NOT NULL,
    status_code         INTEGER NOT NULL,
    response_body       JSONB NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (organization_id, user_id, key)
);
```

---

## 6. Domain Invariants & Real-World Edge-Case Playbook

### 6.1 Recurring Schedules Without History Corruption
- **Rolling Horizon Materialization:** A deterministic generator (triggered on schedule create/update, route view for a future week, and a lightweight daily Go goroutine) materializes concrete `jobs` rows **35 days ahead** for every active `service_schedules` row.
- **Biweekly Parity Safety:** A biweekly rule stores `anchor_date` (e.g., `2026-04-07`). Valid occurrence dates satisfy `(candidate_date - anchor_date) % 14 == 0`.
- **Rain-Day Bulk Push:** When the owner taps **"Rain Push: Move remaining Tuesday jobs → Wednesday"**, the backend executes a single transaction:
  1. Finds all `jobs` where `scheduled_date = Tuesday` and `status = 'scheduled'`.
  2. Updates `scheduled_date = Wednesday`, appends them to Wednesday's `route_order`, and leaves `original_anchor_date = Tuesday` untouched.
  3. Writes a single batch + per-job `audit_logs` entry (`action = 'route.rain_push'`, reason `"Rain delay"`).
  4. Because `UNIQUE (schedule_id, original_anchor_date)` still holds `Tuesday`, the schedule generator **never re-creates a duplicate Tuesday cut**, and next week's cut still lands cleanly on Tuesday!
- **Rate Increases & Frequency Changes:**
  - Updating `properties.default_rate_cents` from `\$55` to `\$65` updates **only future `scheduled` jobs** (optional checkbox: *"Apply new rate to already-scheduled upcoming cuts?"*) and **never touches `completed` jobs** because completed jobs snapshot `job_line_items.unit_price_cents` and `jobs.total_cents`.

### 6.2 Client Ledger & Payment Edge Cases
- **Lump-Sum Check (`\$180` for 3 cuts):** Recording a payment opens the Allocation Sheet, pre-filling oldest unpaid jobs first (**FIFO**), while letting the owner toggle/adjust amounts per job.
- **Overpayment / Account Credit:** If a client hands over `\$200` cash on a `\$165` balance, `payments.amount_cents = 20000`, `SUM(allocations) = 16500`, and the remaining **`\$35.00` automatically sits as Unallocated Credit** on the client's ledger (ready to apply to their next cut with 1 tap).
- **Honest Typos vs. Fraud Protection:**
  - *Mistyped Payment (`\$600` instead of `\$60`):* User clicks **Void Payment** (enters reason `"Typo — entered 600 instead of 60"`). `payments.status` becomes `'voided'`, `v_job_billing` immediately recalculates balances, and the owner enters the corrected `\$60` payment. Both events remain permanently visible in the ledger & audit timeline.
  - *Accidental "Completed" Tap:* A `completed` job can be reverted to `scheduled` **only if it has `\$0` in active `payment_allocations`** (if paid, the UI instructs the owner to void/unallocate the payment first). Both state changes are recorded in `audit_logs`.

### 6.3 Media Evidence & Privacy Pipeline
1. **Upload Guardrails:** Max 15 MB per file; inspect magic bytes (`image/jpeg`, `image/png`, `image/webp`, `image/heic` converted client-side on iOS Safari/Capacitor to JPEG).
2. **EXIF Capture → Strip:** Go parses `DateTimeOriginal` and optional GPS coordinates into `media_attachments`, then decodes, auto-rotates via orientation tag, resizes (`max 2048px` full + `480px` thumb), and **re-encodes fresh WebP/JPEG bytes with zero EXIF metadata**.
3. **Auth-Gated Streaming:** Photos are never exposed at unauthenticated public URLs. Requests hit `GET /api/v1/media/{id}?size=thumb|full`, verify session + `organization_id` ownership, and stream with `Cache-Control: private, max-age=86400` and `ETag: sha256_hex`.
4. **Portfolio Gallery Safety:** The PostgreSQL `CHECK` constraint guarantees `payment_proof` (checks/cash) and `issue_damage` photos can never be flagged `is_portfolio_featured = TRUE`.

### 6.4 Tenant Isolation & Future Extension Points
- Every authenticated request extracts `(user_id, organization_id, role)` from the server-side `sessions` table into Go's `context.Context`.
- **Every `sqlc` query requires `organization_id = $1` as its first parameter** (verified by static review + cross-tenant integration tests).
- **Phase 2 Crew & Client Portal** require **zero schema rewrite**: `org_memberships.role` (`crew`, `client`), `org_memberships.client_id`, and `jobs.assigned_user_id` are already first-class columns.

---

## 7. Key Screens & Mobile-First Field UX

### Outdoor / Sunlight Ergonomics
- **High-Contrast Daylight Theme (Default):** Pure white cards (`#FFFFFF`) on subtle cool-gray canvas (`#F3F5F4`), deep forest-slate typography (`#0F1F17`, contrast > 12:1), crisp status badges with icons (never color-only), and **48px–56px minimum touch targets** for sweaty or gloved thumbs.
- **Bottom Thumb Navigation (4 Tabs):** `Today` · `Schedule` · `Clients` · `Ledger` (+ quick `+` FAB for Add Payment / Add Job).

### Core Screen Flows
1. **Today's Route (Home Screen):**
   - Header: Date, progress bar (`6 / 11 Completed`), offline sync pill, and **"Rain Push"** button.
   - Drag-to-reorder stop cards showing: Stop `#`, Client Name, Property Address, **Red Dog/Hazard Badge** (if set), Gate Code chip, Price (`\$65`), and 1-tap action strip:
     - **Navigate** (`maps://` on iOS / `geo:` or Google Maps universal link)
     - **Call / SMS** (`tel:` / `sms:`)
     - **Complete** (1-tap marks completed + opens lightweight post-cut drawer to snap `After` photo, add an add-on line item, or record on-the-spot cash/check payment).
2. **Week Schedule View:**
   - 7-day strip showing job counts & projected revenue per day; tap any day to manage stops or drag/move individual jobs without altering recurring rules.
3. **Job Detail & Proof Drawer:**
   - Line items list (+ 1-tap catalog add-ons), status controls (`Completed`, `Skipped`, `Cancelled`, `Rescheduled`), camera capture buttons (`Before`, `After`, `Issue`), **Share Receipt** button (copies/shares formatted summary: date, address, itemized services, total, paid/balance status), and expandable **Audit History**.
4. **Client Profile & Ledger:**
   - Top KPI bar: **Current Balance Due** (or Credit), Total Collected YTD, and **Record Payment** primary CTA.
   - Tabs: **Properties** (multi-house list with schedule & gate/dog details), **Ledger** (interleaved chronological charges & payments with allocation pills + Void action), **Photos**, and **Audit Trail**.
5. **Owner Dashboard & Portfolio Gallery (under Ledger / More):**
   - Outstanding balances aging list (1-tap SMS reminder with pre-filled balance message), collected vs. billed chart, and a clean **Portfolio Gallery** showing starred `before`/`after` pairs.
6. **Login & Live Demo Banner:**
   - Clean login form + prominent **"Explore Live Portfolio Demo"** button. Inside the demo org, a slim top banner notes *"Demo Sandbox — resets daily at 03:00 UTC"* with demo-safe guardrails (password/2FA mutations disabled, upload quota capped).

---

## 8. Security & Self-Hosted Docker Compose Blueprint

### 8.1 Security Controls (Zero-Trust DMZ LXC)
- **Container Hardening:** Go binary runs in `gcr.io/distroless/static-debian12:nonroot` (`UID 65532`), `read_only: true`, `cap_drop: [ALL]`, `security_opt: [no-new-privileges:true]`.
- **Network Isolation:** PostgreSQL listens **only** on an internal Docker bridge network (`internal: true`)—zero host ports exposed (`5432` is unreachable from LAN or WAN).
- **Public Exposure:** `cloudflared` establishes outbound-only tunnels to Cloudflare Edge; only port `8080` of `turfledger-app` is routed to `turf.peanutdevs.com`.
- **Auth & Abuse Protection:**
  - Passwords hashed with **Argon2id** (`m=64MB, t=3, p=1`).
  - CSRF protection via `SameSite=Lax` cookies + custom header check (`X-Requested-With` / Origin validation) on browser mutations; Capacitor mobile uses `Authorization: Bearer` stored in iOS Keychain / Android EncryptedSharedPreferences.
  - Per-IP & per-account rate limiting on `/api/v1/auth/login` and `/api/v1/auth/totp`.
  - Strict security headers (`Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`).

### 8.2 Hardened `docker-compose.yml` Blueprint

```yaml
services:
  postgres:
    image: postgres:17-alpine
    container_name: turfledger-db
    restart: unless-stopped
    user: "70:70" # Official alpine postgres UID/GID
    environment:
      POSTGRES_DB: turfledger
      POSTGRES_USER: turfledger
      POSTGRES_PASSWORD_FILE: /run/secrets/db_password
    command:
      - "postgres"
      - "-c"
      - "shared_buffers=64MB"
      - "-c"
      - "work_mem=4MB"
      - "-c"
      - "effective_cache_size=192MB"
      - "-c"
      - "max_connections=30"
    volumes:
      - pg_data:/var/lib/postgresql/data
    secrets:
      - db_password
    networks:
      - db_internal
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U turfledger -d turfledger"]
      interval: 10s
      timeout: 3s
      retries: 5
    security_opt:
      - no-new-privileges:true

  app:
    build:
      context: .
      dockerfile: Dockerfile # Multi-stage: Node build SPA -> Go static binary -> distroless:nonroot
    image: turfledger:latest
    container_name: turfledger-app
    restart: unless-stopped
    read_only: true
    tmpfs:
      - /tmp:size=64M,noexec,nosuid
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    environment:
      APP_ENV: production
      APP_PORT: "8080"
      APP_PUBLIC_URL: "https://turf.peanutdevs.com"
      DB_HOST: postgres
      DB_NAME: turfledger
      DB_USER: turfledger
      DB_PASSWORD_FILE: /run/secrets/db_password
      APP_ENC_KEY_FILE: /run/secrets/app_enc_key
      STORAGE_DRIVER: local        # Flip to 's3' for Cloudflare R2 / MinIO
      STORAGE_LOCAL_DIR: /data/media
      DEMO_MODE_ENABLED: "true"
      DEMO_RESET_CRON: "0 3 * * *"
    volumes:
      - media_data:/data/media
    secrets:
      - db_password
      - app_enc_key
    depends_on:
      postgres:
        condition: service_healthy
    networks:
      - db_internal
      - edge_net
    healthcheck:
      test: ["/turfledger", "healthcheck"]
      interval: 15s
      timeout: 3s
      retries: 3

  cloudflared:
    image: cloudflare/cloudflared:latest
    container_name: turfledger-tunnel
    restart: unless-stopped
    command: tunnel --no-autoupdate run
    environment:
      TUNNEL_TOKEN_FILE: /run/secrets/cf_tunnel_token
    secrets:
      - cf_tunnel_token
    networks:
      - edge_net
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    read_only: true

networks:
  db_internal:
    internal: true
  edge_net:

volumes:
  pg_data:
  media_data:

secrets:
  db_password:
    file: ./secrets/db_password.txt
  app_enc_key:
    file: ./secrets/app_enc_key.txt
  cf_tunnel_token:
    file: ./secrets/cf_tunnel_token.txt
```

### 8.3 3-2-1 Backup & Restore Strategy
Because both state stores are simple and local (`pg_data` + `/data/media`), nightly backups run via a lightweight host cron/systemd timer:
1. **Consistent DB Dump:** `docker exec turfledger-db pg_dump -U turfledger -Fc turfledger > /backups/staging/turfledger.dump`
2. **Deduplicated Encrypted Snapshot (`restic`):** Back up `/backups/staging/turfledger.dump` + `/var/lib/docker/volumes/.../media_data` to:
   - **Copy 2 (Local NAS / Proxmox Backup Server):** fast LAN restore.
   - **Copy 3 (Offsite Cloud — Backblaze B2 or Cloudflare R2):** encrypted at rest, retention `--keep-daily 14 --keep-weekly 8 --keep-monthly 6`.
3. **Monthly Restore Drill:** Script spins up an ephemeral Postgres container, runs `pg_restore`, and verifies row counts + `audit_logs` integrity.

---

## 9. Testing Strategy & Recommended Build Milestones

### 9.1 Automated Testing Pyramid (Portfolio Differentiator)
- **Go Unit Tests:** Recurrence date generation (biweekly parity, DST transitions, leap years), ledger allocation & credit math, EXIF extraction/stripping, idempotency hash matching.
- **PostgreSQL Integration Tests (`testcontainers-go`):**
  - Verify `audit_logs` trigger rejects `UPDATE`/`DELETE`.
  - Verify cross-tenant isolation (Org A token can never read/mutate Org B's jobs, payments, or media).
  - Verify rain-day bulk push does not cause duplicate schedule materialization.
  - Verify historical job price snapshot remains unchanged after property rate increases.
  - Verify reverting a paid job is blocked until payment is voided/unallocated.
- **Frontend & E2E Tests (Vitest + Playwright):**
  - Mobile viewport (`390x844`) field workflow: login → Today's Route → mark completed → upload photo → record lump-sum check across 2 cuts → void payment → inspect audit trail.
  - Offline simulation (`context.setOffline(true)`): complete job offline → restore network → assert outbox flushes once without duplicates.

### 9.2 Implementation Milestones (All 6 Shipped in `v1.0.0`)
1. **Milestone 1 — Skeleton, Auth & Infra (`v0.1.0`):** Monorepo (`/api` Go 1.26 + `/web` React 19/TypeScript/Vite 6/Tailwind v4), single static binary (`embed.FS`, ~14 MB), `goose` migrations, Argon2id sessions, optional TOTP 2FA + recovery codes, CSRF & rate limiting, multi-arch GHCR release pipeline (`release.yml`), and hardened `docker-compose.yml`.
2. **Milestone 2 — Bilingual CRM & Service Catalog (`v0.2.x`):** Full English / Spanish (`EN` / `ES`) i18n, Clients & Multi-Property CRM (dog banners, tap-to-copy gate codes, 1-tap Navigate/Call/SMS, soft-archiving), structured Billing Preference presets, proximity-biased US address autocomplete (ArcGIS US Suggest), and public-domain US Census + OSM Nominatim coordinate resolution.
3. **Milestone 3 — Recurrence Engine & Grouped Route Board (`v0.3.0` + `v0.4.2`):** Pure calendar recurrence engine (`weekly`, `biweekly`, `every_n_days`, `monthly`), 35-day rolling-horizon materialization, **Grouped Per-House Stop Cards** (Lawn Care + One-Off Jobs consolidated per property with per-task Complete/Paid/Move Day/Add-Ons and house-level Complete All / Pay All), drag-and-drop stop ordering, battery-safe on-demand **Near Me** pull-to-top with automatic coord backfill, and **Rain-Day Bulk Push** with preview & 1-tap Undo.
4. **Milestone 4 — Ledger, Payments, CSV Import & Org Backups (`v0.4.x`):** Historical price snapshots, FIFO lump-sum check allocation + account credits, enriched payment breakdowns (showing exact covered jobs, dates, addresses, and 1-tap photo links), void-only payments, 1-tap Open in Ledger from paid route stops, CSV bulk import + Resolution Queue, per-org JSON backup & restore, friendly server-unreachable handling, in-app Change Password, and `reset-password` CLI.
5. **Milestone 5 — Optional Photo Proof, Grouped Gallery & Offline Outbox (`v0.5.x`):** Pure-Go EXIF extraction → privacy-stripped JPEG re-encode + 480px thumbnails + SHA-256 digests, local disk + zero-dependency S3/R2 `ObjectStore` adapter, staged `Save Photo` flow with smart Before→After prompting and inline retagging, **Gallery grouped by Day → Residence → Job** (side-by-side Before/After, Lawn Care vs. One-Off filter, date range picker, phone/address/name search, direct editing, DB-enforced exclusion of payment proof & damage photos), and IndexedDB offline Outbox + `X-Idempotency-Key` middleware.
6. **Milestone 6 — Demo Auto-Reset, Capacitor Mobile, E2E & Proxmox Ops (`v1.0.0`):** Nightly `DEMO_RESET_CRON` scheduler + `reset-demo` CLI (preserving immutable `audit_logs` and real tenants), Capacitor iOS/Android config + Bearer token adapter (`docs/MOBILE.md`), Playwright mobile-viewport & offline-sync E2E suite (`web/e2e/`), and Proxmox `restic` 3-2-1 backup, monthly restore drill, and systemd timer scripts (`ops/`, `docs/DEPLOY.md`).

---

### Review Checkpoints Before Writing Code
1. **Project Name & Repository Location:** Confirm the final name (e.g., *TurfLedger* or your preferred name) and where you want the monorepo scaffolded.
2. **Single-Container vs. Separate Proxy:** Confirm you're happy with the Go binary serving the built Vite SPA directly (`embed.FS`—leanest footprint), or if you prefer a separate Caddy/Nginx container in front.
3. **Ready to Start Milestone 1?** Once you approve this spec (or request tweaks), we can kick off Milestone 1 cleanly.
