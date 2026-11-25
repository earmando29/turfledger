-- +goose Up
-- ============================================================
-- 1. TENANCY, AUTH & RBAC (Crew & Client Portal Ready)
-- ============================================================
CREATE TABLE organizations (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name                TEXT NOT NULL,
    slug                TEXT NOT NULL UNIQUE,
    timezone            TEXT NOT NULL DEFAULT 'America/Chicago',
    default_tax_bps     INTEGER NOT NULL DEFAULT 0 CHECK (default_tax_bps BETWEEN 0 AND 2500),
    is_demo             BOOLEAN NOT NULL DEFAULT FALSE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE users (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email               TEXT NOT NULL UNIQUE,
    password_hash       TEXT NOT NULL,
    full_name           TEXT NOT NULL,
    phone               TEXT,
    totp_secret_enc     BYTEA,
    totp_enabled        BOOLEAN NOT NULL DEFAULT FALSE,
    is_active           BOOLEAN NOT NULL DEFAULT TRUE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TYPE org_role AS ENUM ('owner', 'admin', 'crew', 'client');

CREATE TABLE org_memberships (
    organization_id     UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role                org_role NOT NULL,
    client_id           UUID,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (organization_id, user_id)
);

CREATE TABLE sessions (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    organization_id     UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    token_hash          BYTEA NOT NULL UNIQUE,
    device_label        TEXT,
    ip_address          TEXT,
    expires_at          TIMESTAMPTZ NOT NULL,
    revoked_at          TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_sessions_user_active ON sessions (user_id) WHERE revoked_at IS NULL;

CREATE TABLE user_totp_recovery_codes (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash           BYTEA NOT NULL,
    used_at             TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_recovery_codes_user ON user_totp_recovery_codes (user_id) WHERE used_at IS NULL;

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
    label               TEXT,
    address_line1       TEXT NOT NULL,
    address_line2       TEXT,
    city                TEXT NOT NULL,
    state               TEXT NOT NULL,
    postal_code         TEXT NOT NULL,
    lat                 DOUBLE PRECISION,
    lng                 DOUBLE PRECISION,
    gate_code           TEXT,
    has_dog_warning     BOOLEAN NOT NULL DEFAULT FALSE,
    hazard_notes        TEXT,
    service_notes       TEXT,
    default_rate_cents  BIGINT NOT NULL CHECK (default_rate_cents >= 0),
    default_service_day SMALLINT CHECK (default_service_day BETWEEN 0 AND 6),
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
    name                TEXT NOT NULL,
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
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id      UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    property_id          UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    title                TEXT NOT NULL DEFAULT 'Standard Lawn Service',
    recurrence_kind      recurrence_kind NOT NULL,
    interval_days        INTEGER CHECK (interval_days IS NULL OR interval_days > 0),
    day_of_week          SMALLINT CHECK (day_of_week BETWEEN 0 AND 6),
    anchor_date          DATE NOT NULL,
    price_override_cents BIGINT CHECK (price_override_cents IS NULL OR price_override_cents >= 0),
    is_active            BOOLEAN NOT NULL DEFAULT TRUE,
    paused_until         DATE,
    effective_until      DATE,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_schedules_org_active ON service_schedules (organization_id, is_active);

CREATE TABLE jobs (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id       UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    client_id             UUID NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
    property_id           UUID NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
    schedule_id           UUID REFERENCES service_schedules(id) ON DELETE SET NULL,
    assigned_user_id      UUID REFERENCES users(id) ON DELETE SET NULL,
    original_anchor_date  DATE,
    scheduled_date        DATE NOT NULL,
    route_order           INTEGER NOT NULL DEFAULT 1000,
    status                job_status NOT NULL DEFAULT 'scheduled',
    is_waived             BOOLEAN NOT NULL DEFAULT FALSE,
    subtotal_cents        BIGINT NOT NULL DEFAULT 0 CHECK (subtotal_cents >= 0),
    tax_rate_bps          INTEGER NOT NULL DEFAULT 0 CHECK (tax_rate_bps BETWEEN 0 AND 2500),
    tax_cents             BIGINT NOT NULL DEFAULT 0 CHECK (tax_cents >= 0),
    total_cents           BIGINT NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
    completion_notes      TEXT,
    completed_at          TIMESTAMPTZ,
    completed_by_user_id  UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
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
    unit_price_cents    BIGINT NOT NULL CHECK (unit_price_cents >= 0),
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
    reference_number    TEXT,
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
    sha256_hex            TEXT NOT NULL,
    captured_at           TIMESTAMPTZ,
    gps_lat               DOUBLE PRECISION,
    gps_lng               DOUBLE PRECISION,
    caption               TEXT,
    uploaded_by_user_id   UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    deleted_at            TIMESTAMPTZ,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_media_target CHECK (job_id IS NOT NULL OR payment_id IS NOT NULL),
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
    entity_type         TEXT NOT NULL,
    entity_id           UUID NOT NULL,
    action              TEXT NOT NULL,
    before_state        JSONB,
    after_state         JSONB,
    note                TEXT,
    ip_address          TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_org_entity ON audit_logs (organization_id, entity_type, entity_id, created_at DESC);
CREATE INDEX idx_audit_org_time ON audit_logs (organization_id, created_at DESC);

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'audit_logs is append-only; UPDATE and DELETE are forbidden';
END;
$$ LANGUAGE plpgsql;
-- +goose StatementEnd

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

-- +goose Down
DROP TABLE IF EXISTS idempotency_keys;
DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
DROP FUNCTION IF EXISTS prevent_audit_log_mutation();
DROP TABLE IF EXISTS audit_logs;
DROP TABLE IF EXISTS media_attachments;
DROP TYPE IF EXISTS media_category;
DROP VIEW IF EXISTS v_job_billing;
DROP TABLE IF EXISTS payment_allocations;
DROP TABLE IF EXISTS payments;
DROP TYPE IF EXISTS payment_status;
DROP TYPE IF EXISTS payment_method;
DROP TABLE IF EXISTS job_line_items;
DROP TABLE IF EXISTS jobs;
DROP TABLE IF EXISTS service_schedules;
DROP TYPE IF EXISTS job_status;
DROP TYPE IF EXISTS recurrence_kind;
DROP TABLE IF EXISTS service_catalog;
DROP TABLE IF EXISTS properties;
DROP TABLE IF EXISTS clients;
DROP TYPE IF EXISTS property_status;
DROP TYPE IF EXISTS contact_method;
DROP TABLE IF EXISTS user_totp_recovery_codes;
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS org_memberships;
DROP TYPE IF EXISTS org_role;
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS organizations;
