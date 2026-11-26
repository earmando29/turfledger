-- ============================================================
-- JOB LINE ITEMS & TOTAL RECALCULATION
-- ============================================================

-- name: DeleteJobLineItem :execrows
DELETE FROM job_line_items
WHERE organization_id = $1 AND job_id = $2 AND id = $3;

-- name: UpdateJobTotals :one
UPDATE jobs
SET subtotal_cents = $3,
    tax_cents = $4,
    total_cents = $5,
    updated_at = now()
WHERE organization_id = $1 AND id = $2
RETURNING *;

-- ============================================================
-- CLIENT LEDGER, PAYMENTS & ALLOCATIONS (VOID-ONLY)
-- ============================================================

-- name: CreatePayment :one
INSERT INTO payments (
    organization_id,
    client_id,
    amount_cents,
    method,
    reference_number,
    received_at,
    notes,
    recorded_by_user_id
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
RETURNING *;

-- name: CreatePaymentAllocation :one
INSERT INTO payment_allocations (
    organization_id,
    payment_id,
    job_id,
    amount_cents
)
VALUES ($1, $2, $3, $4)
RETURNING *;

-- name: GetPaymentByID :one
SELECT * FROM payments
WHERE organization_id = $1 AND id = $2;

-- name: VoidPayment :one
UPDATE payments
SET status = 'voided',
    voided_at = now(),
    voided_by_user_id = $3,
    void_reason = $4
WHERE organization_id = $1 AND id = $2 AND status = 'posted'
RETURNING *;

-- name: ListClientUnpaidJobsFIFO :many
SELECT
    j.id,
    j.scheduled_date,
    j.total_cents,
    p.address_line1,
    p.label AS property_label,
    vb.billable_cents::BIGINT AS billable_cents,
    vb.paid_cents::BIGINT AS paid_cents,
    vb.balance_due_cents::BIGINT AS balance_due_cents,
    vb.payment_state::TEXT AS payment_state
FROM jobs j
JOIN properties p ON p.id = j.property_id AND p.organization_id = j.organization_id
JOIN v_job_billing vb ON vb.job_id = j.id
WHERE j.organization_id = $1
  AND j.client_id = $2
  AND vb.balance_due_cents > 0
ORDER BY j.scheduled_date ASC, j.created_at ASC;

-- name: GetJobBillingByID :one
SELECT
    job_id,
    billable_cents::BIGINT AS billable_cents,
    paid_cents::BIGINT AS paid_cents,
    balance_due_cents::BIGINT AS balance_due_cents,
    payment_state::TEXT AS payment_state
FROM v_job_billing
WHERE organization_id = $1 AND job_id = $2;

-- name: ListClientJobsWithBilling :many
SELECT
    j.id,
    j.schedule_id,
    j.scheduled_date,
    j.status,
    j.is_waived,
    j.subtotal_cents,
    j.tax_cents,
    j.total_cents,
    j.completed_at,
    j.completion_notes,
    p.label AS property_label,
    p.address_line1,
    vb.billable_cents::BIGINT AS billable_cents,
    vb.paid_cents::BIGINT AS paid_cents,
    vb.balance_due_cents::BIGINT AS balance_due_cents,
    vb.payment_state::TEXT AS payment_state,
    COALESCE(
        s.title,
        (SELECT li.description FROM job_line_items li WHERE li.job_id = j.id ORDER BY li.sort_order ASC, li.created_at ASC LIMIT 1),
        ''
    )::TEXT AS job_title,
    COALESCE((SELECT COUNT(*) FROM media_attachments ma WHERE ma.job_id = j.id AND ma.deleted_at IS NULL), 0)::INTEGER AS photo_count
FROM jobs j
JOIN properties p ON p.id = j.property_id AND p.organization_id = j.organization_id
JOIN v_job_billing vb ON vb.job_id = j.id
LEFT JOIN service_schedules s ON s.id = j.schedule_id AND s.organization_id = j.organization_id
WHERE j.organization_id = $1 AND j.client_id = $2
ORDER BY j.scheduled_date DESC, j.created_at DESC
LIMIT 100;

-- name: ListClientPayments :many
SELECT
    p.*,
    COALESCE(SUM(pa.amount_cents), 0)::BIGINT AS allocated_cents,
    COALESCE((SELECT COUNT(*) FROM media_attachments ma WHERE ma.payment_id = p.id AND ma.deleted_at IS NULL), 0)::INTEGER AS proof_photo_count
FROM payments p
LEFT JOIN payment_allocations pa ON pa.payment_id = p.id
WHERE p.organization_id = $1 AND p.client_id = $2
GROUP BY p.id
ORDER BY p.received_at DESC, p.created_at DESC
LIMIT 100;

-- name: ListRecentOrgPayments :many
SELECT
    p.*,
    c.full_name AS client_name,
    COALESCE(SUM(pa.amount_cents), 0)::BIGINT AS allocated_cents,
    COALESCE((SELECT COUNT(*) FROM media_attachments ma WHERE ma.payment_id = p.id AND ma.deleted_at IS NULL), 0)::INTEGER AS proof_photo_count
FROM payments p
JOIN clients c ON c.id = p.client_id AND c.organization_id = p.organization_id
LEFT JOIN payment_allocations pa ON pa.payment_id = p.id
WHERE p.organization_id = $1
GROUP BY p.id, c.full_name
ORDER BY p.received_at DESC, p.created_at DESC
LIMIT 50;

-- name: ListPaymentAllocationsWithJobs :many
SELECT
    pa.payment_id,
    pa.job_id,
    pa.amount_cents,
    j.scheduled_date,
    j.schedule_id,
    p.label AS property_label,
    p.address_line1,
    COALESCE(
        s.title,
        (SELECT li.description FROM job_line_items li WHERE li.job_id = j.id ORDER BY li.sort_order ASC, li.created_at ASC LIMIT 1),
        ''
    )::TEXT AS job_title,
    COALESCE((SELECT COUNT(*) FROM media_attachments ma WHERE ma.job_id = j.id AND ma.deleted_at IS NULL), 0)::INTEGER AS photo_count
FROM payment_allocations pa
JOIN jobs j ON j.id = pa.job_id AND j.organization_id = pa.organization_id
JOIN properties p ON p.id = j.property_id AND p.organization_id = pa.organization_id
LEFT JOIN service_schedules s ON s.id = j.schedule_id AND s.organization_id = j.organization_id
WHERE pa.organization_id = $1
  AND pa.payment_id = ANY(sqlc.arg(payment_ids)::UUID[])
ORDER BY j.scheduled_date DESC, pa.created_at ASC;

-- name: ListClientBalances :many
WITH billed AS (
    SELECT vb.client_id,
           COALESCE(SUM(vb.billable_cents), 0)::BIGINT AS total_billed_cents,
           COALESCE(SUM(vb.paid_cents), 0)::BIGINT AS allocated_paid_cents,
           COALESCE(SUM(vb.balance_due_cents), 0)::BIGINT AS open_jobs_due_cents,
           COUNT(*) FILTER (WHERE vb.balance_due_cents > 0)::BIGINT AS unpaid_jobs_count,
           MIN(j.scheduled_date) FILTER (WHERE vb.balance_due_cents > 0) AS oldest_unpaid_date
    FROM v_job_billing vb
    JOIN jobs j ON j.id = vb.job_id
    WHERE vb.organization_id = $1
    GROUP BY vb.client_id
),
paid AS (
    SELECT pay.client_id,
           COALESCE(SUM(pay.amount_cents), 0)::BIGINT AS total_paid_cents
    FROM payments pay
    WHERE pay.organization_id = $1 AND pay.status = 'posted'
    GROUP BY pay.client_id
)
SELECT
    c.id AS client_id,
    c.full_name AS client_name,
    c.company_name,
    c.phone,
    c.preferred_contact,
    COALESCE(b.total_billed_cents, 0)::BIGINT AS total_billed_cents,
    COALESCE(p.total_paid_cents, 0)::BIGINT AS total_paid_cents,
    COALESCE(b.open_jobs_due_cents, 0)::BIGINT AS balance_due_cents,
    GREATEST(COALESCE(p.total_paid_cents, 0) - COALESCE(b.allocated_paid_cents, 0), 0)::BIGINT AS credit_cents,
    COALESCE(b.unpaid_jobs_count, 0)::BIGINT AS unpaid_jobs_count,
    b.oldest_unpaid_date
FROM clients c
LEFT JOIN billed b ON b.client_id = c.id
LEFT JOIN paid p ON p.client_id = c.id
WHERE c.organization_id = $1
  AND c.is_archived = FALSE
ORDER BY COALESCE(b.open_jobs_due_cents, 0) DESC, lower(c.full_name) ASC;

-- name: GetOrgDashboardMetrics :one
SELECT
    COALESCE((
        SELECT SUM(pay.amount_cents) FROM payments pay
        WHERE pay.organization_id = sqlc.arg(organization_id)
          AND pay.status = 'posted'
          AND pay.received_at >= sqlc.arg(period_start_ts)
    ), 0)::BIGINT AS collected_period_cents,
    COALESCE((
        SELECT SUM(jb.total_cents) FROM jobs jb
        WHERE jb.organization_id = sqlc.arg(organization_id)
          AND jb.status = 'completed'
          AND NOT jb.is_waived
          AND jb.scheduled_date >= sqlc.arg(period_start_date)::DATE
    ), 0)::BIGINT AS billed_period_cents,
    COALESCE((
        SELECT SUM(vb.balance_due_cents) FROM v_job_billing vb
        WHERE vb.organization_id = sqlc.arg(organization_id)
    ), 0)::BIGINT AS outstanding_ar_cents,
    COALESCE((
        SELECT COUNT(*) FROM clients cl
        WHERE cl.organization_id = sqlc.arg(organization_id)
          AND cl.is_archived = FALSE
    ), 0)::BIGINT AS active_clients_count;

-- ============================================================
-- RAIN PUSH BATCHES (PREVIEW & UNDO)
-- ============================================================

-- name: CreateRainPushBatch :one
INSERT INTO rain_push_batches (
    organization_id,
    from_date,
    to_date,
    note,
    job_snapshots,
    created_by_user_id
)
VALUES ($1, $2, $3, $4, $5, $6)
RETURNING *;

-- name: ListActiveRainPushBatches :many
SELECT * FROM rain_push_batches
WHERE organization_id = $1
  AND reverted_at IS NULL
ORDER BY created_at DESC
LIMIT 5;

-- name: GetRainPushBatchByID :one
SELECT * FROM rain_push_batches
WHERE organization_id = $1 AND id = $2;

-- name: MarkRainPushBatchReverted :one
UPDATE rain_push_batches
SET reverted_at = now(),
    reverted_by_user_id = $3
WHERE organization_id = $1 AND id = $2 AND reverted_at IS NULL
RETURNING *;

-- ============================================================
-- CSV IMPORT RESOLUTION QUEUE
-- ============================================================

-- name: CreateImportResolutionItem :one
INSERT INTO import_resolution_items (
    organization_id,
    source_filename,
    row_number,
    raw_row,
    parsed_draft,
    error_reasons,
    created_by_user_id
)
VALUES ($1, $2, $3, $4, $5, $6, $7)
RETURNING *;

-- name: ListPendingImportResolutions :many
SELECT * FROM import_resolution_items
WHERE organization_id = $1 AND status = 'pending'
ORDER BY created_at DESC, row_number ASC
LIMIT 200;

-- name: CountPendingImportResolutions :one
SELECT COUNT(*) FROM import_resolution_items
WHERE organization_id = $1 AND status = 'pending';

-- name: GetImportResolutionByID :one
SELECT * FROM import_resolution_items
WHERE organization_id = $1 AND id = $2;

-- name: MarkImportResolutionResolved :one
UPDATE import_resolution_items
SET status = 'resolved',
    resolved_client_id = $3,
    resolved_property_id = $4,
    resolved_at = now()
WHERE organization_id = $1 AND id = $2
RETURNING *;

-- name: DismissImportResolution :one
UPDATE import_resolution_items
SET status = 'dismissed',
    resolved_at = now()
WHERE organization_id = $1 AND id = $2
RETURNING *;

-- ============================================================
-- PER-ORG BACKUP EXPORT QUERIES
-- ============================================================

-- name: ExportOrgClients :many
SELECT * FROM clients WHERE organization_id = $1 ORDER BY created_at ASC;

-- name: ExportOrgProperties :many
SELECT * FROM properties WHERE organization_id = $1 ORDER BY created_at ASC;

-- name: ExportOrgCatalog :many
SELECT * FROM service_catalog WHERE organization_id = $1 ORDER BY created_at ASC;

-- name: ExportOrgSchedules :many
SELECT * FROM service_schedules WHERE organization_id = $1 ORDER BY created_at ASC;

-- name: ExportOrgJobs :many
SELECT * FROM jobs WHERE organization_id = $1 ORDER BY created_at ASC;

-- name: ExportOrgJobLineItems :many
SELECT * FROM job_line_items WHERE organization_id = $1 ORDER BY created_at ASC;

-- name: ExportOrgPayments :many
SELECT * FROM payments WHERE organization_id = $1 ORDER BY created_at ASC;

-- name: ExportOrgPaymentAllocations :many
SELECT * FROM payment_allocations WHERE organization_id = $1 ORDER BY created_at ASC;
