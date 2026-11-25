-- name: InsertAuditLog :one
INSERT INTO audit_logs (
    organization_id,
    actor_user_id,
    actor_role,
    entity_type,
    entity_id,
    action,
    before_state,
    after_state,
    note,
    ip_address
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
RETURNING *;

-- name: ListRecentAuditLogs :many
SELECT * FROM audit_logs
WHERE organization_id = $1
ORDER BY created_at DESC, id DESC
LIMIT $2;

-- name: ListEntityAuditLogs :many
SELECT * FROM audit_logs
WHERE organization_id = $1
  AND entity_type = $2
  AND entity_id = $3
ORDER BY created_at DESC, id DESC
LIMIT $4;
