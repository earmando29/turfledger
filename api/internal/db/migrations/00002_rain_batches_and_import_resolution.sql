-- +goose Up
-- ============================================================
-- 1. RAIN PUSH BATCHES (Supports 1-Tap Preview & Undo Revert)
-- ============================================================
CREATE TABLE rain_push_batches (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id     UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    from_date           DATE NOT NULL,
    to_date             DATE NOT NULL,
    note                TEXT NOT NULL DEFAULT '',
    job_snapshots       JSONB NOT NULL, -- [{"job_id","prev_route_order","client_name","address"}]
    created_by_user_id  UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    reverted_at         TIMESTAMPTZ,
    reverted_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_rain_batches_org_active
    ON rain_push_batches (organization_id, created_at DESC)
    WHERE reverted_at IS NULL;

-- ============================================================
-- 2. CSV IMPORT RESOLUTION QUEUE
-- ============================================================
CREATE TABLE import_resolution_items (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id      UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    source_filename      TEXT NOT NULL DEFAULT 'upload.csv',
    row_number           INTEGER NOT NULL,
    status               TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'resolved', 'dismissed')),
    raw_row              JSONB NOT NULL,
    parsed_draft         JSONB NOT NULL,
    error_reasons        TEXT[] NOT NULL DEFAULT '{}',
    resolved_client_id   UUID REFERENCES clients(id) ON DELETE SET NULL,
    resolved_property_id UUID REFERENCES properties(id) ON DELETE SET NULL,
    created_by_user_id   UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    resolved_at          TIMESTAMPTZ,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_import_resolutions_org_pending
    ON import_resolution_items (organization_id, created_at DESC)
    WHERE status = 'pending';

-- +goose Down
DROP TABLE IF EXISTS import_resolution_items;
DROP TABLE IF EXISTS rain_push_batches;
