-- ============================================================
-- SERVICE SCHEDULES (RECURRING RULES)
-- ============================================================

-- name: ListSchedulesByOrg :many
SELECT
    s.*,
    p.label AS property_label,
    p.address_line1,
    p.city,
    p.state,
    p.postal_code,
    p.default_rate_cents,
    p.status AS property_status,
    c.id AS client_id,
    c.full_name AS client_name
FROM service_schedules s
JOIN properties p ON p.id = s.property_id AND p.organization_id = s.organization_id
JOIN clients c ON c.id = p.client_id AND c.organization_id = s.organization_id
WHERE s.organization_id = $1
ORDER BY s.is_active DESC, COALESCE(s.day_of_week, 7) ASC, lower(c.full_name) ASC;

-- name: ListActiveSchedulesForHorizon :many
SELECT
    s.*,
    p.client_id,
    p.default_rate_cents,
    p.default_route_order
FROM service_schedules s
JOIN properties p ON p.id = s.property_id AND p.organization_id = s.organization_id
JOIN clients c ON c.id = p.client_id AND c.organization_id = s.organization_id
WHERE s.organization_id = $1
  AND s.is_active = TRUE
  AND p.status = 'active'
  AND c.is_archived = FALSE;

-- name: GetScheduleByID :one
SELECT * FROM service_schedules
WHERE organization_id = $1 AND id = $2;

-- name: ListSchedulesByProperty :many
SELECT * FROM service_schedules
WHERE organization_id = $1 AND property_id = $2
ORDER BY is_active DESC, created_at ASC;

-- name: CountSchedulesByOrg :one
SELECT COUNT(*) FROM service_schedules WHERE organization_id = $1;

-- name: CreateSchedule :one
INSERT INTO service_schedules (
    organization_id,
    property_id,
    title,
    recurrence_kind,
    interval_days,
    day_of_week,
    anchor_date,
    price_override_cents,
    is_active,
    paused_until,
    effective_until
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
RETURNING *;

-- name: UpdateSchedule :one
UPDATE service_schedules
SET title = $3,
    recurrence_kind = $4,
    interval_days = $5,
    day_of_week = $6,
    anchor_date = $7,
    price_override_cents = $8,
    is_active = $9,
    paused_until = $10,
    effective_until = $11,
    updated_at = now()
WHERE organization_id = $1 AND id = $2
RETURNING *;

-- ============================================================
-- JOBS & ROUTE OPERATIONS
-- ============================================================

-- name: MaterializeJobFromSchedule :one
INSERT INTO jobs (
    organization_id,
    client_id,
    property_id,
    schedule_id,
    original_anchor_date,
    scheduled_date,
    route_order,
    status,
    subtotal_cents,
    tax_rate_bps,
    tax_cents,
    total_cents
)
VALUES ($1, $2, $3, $4, $5, $6, $7, 'scheduled', $8, $9, $10, $11)
ON CONFLICT (schedule_id, original_anchor_date) DO NOTHING
RETURNING *;

-- name: CreateAdHocJob :one
INSERT INTO jobs (
    organization_id,
    client_id,
    property_id,
    schedule_id,
    original_anchor_date,
    scheduled_date,
    route_order,
    status,
    subtotal_cents,
    tax_rate_bps,
    tax_cents,
    total_cents
)
VALUES ($1, $2, $3, NULL, NULL, $4, $5, 'scheduled', $6, $7, $8, $9)
RETURNING *;

-- name: CreateJobLineItem :one
INSERT INTO job_line_items (
    organization_id,
    job_id,
    catalog_item_id,
    description,
    quantity,
    unit_price_cents,
    line_total_cents,
    is_taxable,
    sort_order
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
RETURNING *;

-- name: ListJobLineItems :many
SELECT * FROM job_line_items
WHERE organization_id = $1 AND job_id = $2
ORDER BY sort_order ASC, created_at ASC;

-- name: ListJobsByDateRange :many
SELECT
    j.*,
    c.full_name AS client_name,
    c.phone AS client_phone,
    c.preferred_contact AS client_preferred_contact,
    c.billing_notes AS client_billing_notes,
    p.label AS property_label,
    p.address_line1,
    p.address_line2,
    p.city,
    p.state,
    p.postal_code,
    p.lat,
    p.lng,
    p.gate_code,
    p.has_dog_warning,
    p.hazard_notes,
    p.service_notes,
    s.title AS schedule_title,
    s.recurrence_kind,
    s.interval_days AS schedule_interval_days,
    vb.paid_cents::BIGINT AS paid_cents,
    vb.balance_due_cents::BIGINT AS balance_due_cents,
    vb.payment_state::TEXT AS payment_state,
    COALESCE((SELECT COUNT(*) FROM job_line_items li WHERE li.job_id = j.id), 0)::INTEGER AS line_item_count,
    COALESCE((SELECT li.description FROM job_line_items li WHERE li.job_id = j.id ORDER BY li.sort_order ASC, li.created_at ASC LIMIT 1), '')::TEXT AS primary_description,
    COALESCE((SELECT COUNT(*) FROM media_attachments ma WHERE ma.job_id = j.id AND ma.deleted_at IS NULL), 0)::INTEGER AS photo_count
FROM jobs j
JOIN clients c ON c.id = j.client_id AND c.organization_id = j.organization_id
JOIN properties p ON p.id = j.property_id AND p.organization_id = j.organization_id
JOIN v_job_billing vb ON vb.job_id = j.id
LEFT JOIN service_schedules s ON s.id = j.schedule_id AND s.organization_id = j.organization_id
WHERE j.organization_id = $1
  AND j.scheduled_date >= sqlc.arg(from_date)::DATE
  AND j.scheduled_date <= sqlc.arg(to_date)::DATE
ORDER BY j.scheduled_date ASC, j.route_order ASC, j.created_at ASC;

-- name: GetJobDetailByID :one
SELECT
    j.*,
    c.full_name AS client_name,
    c.phone AS client_phone,
    c.preferred_contact AS client_preferred_contact,
    p.label AS property_label,
    p.address_line1,
    p.address_line2,
    p.city,
    p.state,
    p.postal_code,
    p.lat,
    p.lng,
    p.gate_code,
    p.has_dog_warning,
    p.hazard_notes,
    p.service_notes,
    s.title AS schedule_title,
    s.recurrence_kind
FROM jobs j
JOIN clients c ON c.id = j.client_id AND c.organization_id = j.organization_id
JOIN properties p ON p.id = j.property_id AND p.organization_id = j.organization_id
LEFT JOIN service_schedules s ON s.id = j.schedule_id AND s.organization_id = j.organization_id
WHERE j.organization_id = $1 AND j.id = $2;

-- name: GetJobByID :one
SELECT * FROM jobs
WHERE organization_id = $1 AND id = $2;

-- name: CountActiveAllocationsForJob :one
SELECT COUNT(*)
FROM payment_allocations pa
JOIN payments p ON p.id = pa.payment_id
WHERE pa.organization_id = $1
  AND pa.job_id = $2
  AND p.status = 'posted';

-- name: UpdateJobStatus :one
UPDATE jobs
SET status = $3,
    is_waived = $4,
    completion_notes = $5,
    completed_at = $6,
    completed_by_user_id = $7,
    updated_at = now()
WHERE organization_id = $1 AND id = $2
RETURNING *;

-- name: RescheduleJob :one
UPDATE jobs
SET scheduled_date = $3,
    status = 'scheduled',
    route_order = $4,
    updated_at = now()
WHERE organization_id = $1 AND id = $2
RETURNING *;

-- name: RescheduleJobWithAnchor :one
UPDATE jobs
SET scheduled_date = $3,
    original_anchor_date = $4,
    status = 'scheduled',
    route_order = $5,
    updated_at = now()
WHERE organization_id = $1 AND id = $2
RETURNING *;

-- name: DeleteFutureScheduledJobsForSchedule :exec
DELETE FROM jobs
WHERE jobs.organization_id = $1
  AND jobs.schedule_id = $2
  AND jobs.status = 'scheduled'
  AND jobs.scheduled_date >= sqlc.arg(from_date)::DATE
  AND (sqlc.narg(exclude_job_id)::UUID IS NULL OR jobs.id <> sqlc.narg(exclude_job_id)::UUID)
  AND NOT EXISTS (
      SELECT 1 FROM payment_allocations pa WHERE pa.job_id = jobs.id
  )
  AND NOT EXISTS (
      SELECT 1 FROM media_attachments ma WHERE ma.job_id = jobs.id AND ma.deleted_at IS NULL
  );

-- name: ExistsJobWithScheduleAnchor :one
SELECT EXISTS (
    SELECT 1 FROM jobs
    WHERE organization_id = $1
      AND schedule_id = $2
      AND original_anchor_date = $3
      AND id <> $4
) AS exists_conflict;

-- name: UpdateJobRouteOrder :exec
UPDATE jobs
SET route_order = $3,
    updated_at = now()
WHERE organization_id = $1 AND id = $2 AND scheduled_date = $4;

-- name: GetMaxRouteOrderForDate :one
SELECT COALESCE(MAX(route_order), 0)::INTEGER
FROM jobs
WHERE organization_id = $1 AND scheduled_date = $2;

-- name: ListScheduledJobsForDate :many
SELECT
    j.*,
    c.full_name AS client_name,
    p.label AS property_label,
    p.address_line1,
    p.city,
    p.state
FROM jobs j
JOIN clients c ON c.id = j.client_id AND c.organization_id = j.organization_id
JOIN properties p ON p.id = j.property_id AND p.organization_id = j.organization_id
WHERE j.organization_id = $1
  AND j.scheduled_date = $2
  AND j.status = 'scheduled'
ORDER BY j.route_order ASC, j.created_at ASC;

-- name: ListActivePropertiesByOrg :many
SELECT
    p.id,
    p.client_id,
    p.label,
    p.address_line1,
    p.city,
    p.state,
    p.default_rate_cents,
    p.default_service_day,
    c.full_name AS client_name
FROM properties p
JOIN clients c ON c.id = p.client_id AND c.organization_id = p.organization_id
WHERE p.organization_id = $1
  AND p.status = 'active'
  AND c.is_archived = FALSE
ORDER BY lower(c.full_name) ASC, p.default_route_order ASC;
