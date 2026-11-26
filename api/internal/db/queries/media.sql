-- ============================================================
-- MEDIA EVIDENCE & PORTFOLIO GALLERY
-- ============================================================

-- name: CreateMediaAttachment :one
INSERT INTO media_attachments (
    organization_id,
    job_id,
    payment_id,
    property_id,
    category,
    is_portfolio_featured,
    storage_key,
    thumb_key,
    mime_type,
    size_bytes,
    sha256_hex,
    captured_at,
    gps_lat,
    gps_lng,
    caption,
    uploaded_by_user_id
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
RETURNING *;

-- name: GetMediaAttachmentByID :one
SELECT * FROM media_attachments
WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL;

-- name: ListMediaByJob :many
SELECT * FROM media_attachments
WHERE organization_id = $1 AND job_id = $2 AND deleted_at IS NULL
ORDER BY created_at DESC;

-- name: ListMediaByPayment :many
SELECT * FROM media_attachments
WHERE organization_id = $1 AND payment_id = $2 AND deleted_at IS NULL
ORDER BY created_at DESC;

-- name: ListPortfolioMedia :many
SELECT
    m.*,
    p.label AS property_label,
    p.address_line1 AS property_address,
    p.city AS property_city,
    p.state AS property_state,
    p.postal_code AS property_postal_code,
    c.full_name AS client_name,
    c.phone AS client_phone,
    j.scheduled_date AS job_date,
    j.schedule_id AS job_schedule_id,
    COALESCE(
        s.title,
        (SELECT li.description FROM job_line_items li WHERE li.job_id = j.id ORDER BY li.sort_order ASC, li.created_at ASC LIMIT 1),
        ''
    )::TEXT AS job_title
FROM media_attachments m
LEFT JOIN properties p ON p.id = m.property_id AND p.organization_id = m.organization_id
LEFT JOIN clients c ON c.id = p.client_id AND c.organization_id = m.organization_id
LEFT JOIN jobs j ON j.id = m.job_id AND j.organization_id = m.organization_id
LEFT JOIN service_schedules s ON s.id = j.schedule_id AND s.organization_id = m.organization_id
WHERE m.organization_id = $1
  AND (sqlc.arg(include_unfeatured)::BOOLEAN OR m.is_portfolio_featured = TRUE)
  AND m.category IN ('before', 'after')
  AND m.deleted_at IS NULL
ORDER BY COALESCE(j.scheduled_date, m.created_at::DATE) DESC, p.address_line1 ASC, m.created_at ASC
LIMIT 500;

-- name: UpdateMediaAttachment :one
UPDATE media_attachments
SET category = $3,
    is_portfolio_featured = $4,
    caption = $5
WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL
RETURNING *;

-- name: SoftDeleteMediaAttachment :one
UPDATE media_attachments
SET deleted_at = now(),
    is_portfolio_featured = FALSE
WHERE organization_id = $1 AND id = $2 AND deleted_at IS NULL
RETURNING *;

-- ============================================================
-- OFFLINE OUTBOX IDEMPOTENCY KEYS
-- ============================================================

-- name: GetIdempotencyKey :one
SELECT * FROM idempotency_keys
WHERE organization_id = $1 AND user_id = $2 AND key = $3;

-- name: SaveIdempotencyKey :exec
INSERT INTO idempotency_keys (
    organization_id,
    user_id,
    key,
    request_hash,
    status_code,
    response_body
)
VALUES ($1, $2, $3, $4, $5, $6)
ON CONFLICT (organization_id, user_id, key) DO NOTHING;
