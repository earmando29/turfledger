-- ============================================================
-- CLIENTS
-- ============================================================

-- name: ListClients :many
SELECT
    c.*,
    COUNT(p.id) FILTER (WHERE p.status <> 'archived')::BIGINT AS property_count,
    COALESCE(BOOL_OR(p.has_dog_warning) FILTER (WHERE p.status <> 'archived'), FALSE)::BOOLEAN AS any_dog_warning
FROM clients c
LEFT JOIN properties p ON p.client_id = c.id AND p.organization_id = c.organization_id
WHERE c.organization_id = $1
  AND (sqlc.arg(include_archived)::BOOLEAN OR c.is_archived = FALSE)
  AND (
      sqlc.arg(search)::TEXT = ''
      OR c.full_name ILIKE '%' || sqlc.arg(search)::TEXT || '%'
      OR COALESCE(c.company_name, '') ILIKE '%' || sqlc.arg(search)::TEXT || '%'
      OR COALESCE(c.phone, '') ILIKE '%' || sqlc.arg(search)::TEXT || '%'
      OR COALESCE(c.email, '') ILIKE '%' || sqlc.arg(search)::TEXT || '%'
  )
GROUP BY c.id
ORDER BY c.is_archived ASC, lower(c.full_name) ASC;

-- name: GetClientByID :one
SELECT * FROM clients
WHERE organization_id = $1 AND id = $2;

-- name: CreateClient :one
INSERT INTO clients (
    organization_id,
    full_name,
    company_name,
    phone,
    email,
    preferred_contact,
    billing_notes
)
VALUES ($1, $2, $3, $4, $5, $6, $7)
RETURNING *;

-- name: UpdateClient :one
UPDATE clients
SET full_name = $3,
    company_name = $4,
    phone = $5,
    email = $6,
    preferred_contact = $7,
    billing_notes = $8,
    updated_at = now()
WHERE organization_id = $1 AND id = $2
RETURNING *;

-- name: SetClientArchived :one
UPDATE clients
SET is_archived = $3,
    updated_at = now()
WHERE organization_id = $1 AND id = $2
RETURNING *;

-- name: CountClientsByOrg :one
SELECT COUNT(*) FROM clients WHERE organization_id = $1;

-- ============================================================
-- PROPERTIES (MULTI-PROPERTY PER CLIENT)
-- ============================================================

-- name: ListPropertiesByClient :many
SELECT * FROM properties
WHERE organization_id = $1 AND client_id = $2
ORDER BY
    CASE status WHEN 'active' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END,
    default_route_order ASC,
    created_at ASC;

-- name: GetPropertyByID :one
SELECT * FROM properties
WHERE organization_id = $1 AND id = $2;

-- name: CreateProperty :one
INSERT INTO properties (
    organization_id,
    client_id,
    label,
    address_line1,
    address_line2,
    city,
    state,
    postal_code,
    lat,
    lng,
    gate_code,
    has_dog_warning,
    hazard_notes,
    service_notes,
    default_rate_cents,
    default_service_day,
    default_route_order,
    status
)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
RETURNING *;

-- name: UpdateProperty :one
UPDATE properties
SET label = $3,
    address_line1 = $4,
    address_line2 = $5,
    city = $6,
    state = $7,
    postal_code = $8,
    lat = $9,
    lng = $10,
    gate_code = $11,
    has_dog_warning = $12,
    hazard_notes = $13,
    service_notes = $14,
    default_rate_cents = $15,
    default_service_day = $16,
    default_route_order = $17,
    status = $18,
    updated_at = now()
WHERE organization_id = $1 AND id = $2
RETURNING *;

-- name: SetPropertyStatus :one
UPDATE properties
SET status = $3,
    updated_at = now()
WHERE organization_id = $1 AND id = $2
RETURNING *;

-- name: ListPropertiesMissingCoords :many
SELECT id, address_line1, city, state, postal_code
FROM properties
WHERE organization_id = $1
  AND status <> 'archived'
  AND (lat IS NULL OR lng IS NULL)
ORDER BY created_at DESC
LIMIT $2;

-- name: UpdatePropertyCoords :exec
UPDATE properties
SET lat = $3,
    lng = $4,
    updated_at = now()
WHERE organization_id = $1 AND id = $2;

-- name: UpdatePropertyDefaultServiceDay :exec
UPDATE properties
SET default_service_day = $3,
    updated_at = now()
WHERE organization_id = $1 AND id = $2;

-- ============================================================
-- SERVICE CATALOG (ADD-ON PRESETS)
-- ============================================================

-- name: ListServiceCatalog :many
SELECT * FROM service_catalog
WHERE organization_id = $1
  AND (sqlc.arg(include_inactive)::BOOLEAN OR is_active = TRUE)
ORDER BY is_active DESC, lower(name) ASC;

-- name: GetServiceCatalogItemByID :one
SELECT * FROM service_catalog
WHERE organization_id = $1 AND id = $2;

-- name: CreateServiceCatalogItem :one
INSERT INTO service_catalog (
    organization_id,
    name,
    default_price_cents,
    is_taxable
)
VALUES ($1, $2, $3, $4)
RETURNING *;

-- name: UpdateServiceCatalogItem :one
UPDATE service_catalog
SET name = $3,
    default_price_cents = $4,
    is_taxable = $5,
    is_active = $6
WHERE organization_id = $1 AND id = $2
RETURNING *;

-- name: DeactivateServiceCatalogItem :one
UPDATE service_catalog
SET is_active = FALSE
WHERE organization_id = $1 AND id = $2
RETURNING *;
