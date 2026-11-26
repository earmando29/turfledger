-- name: CountNonDemoOrganizations :one
SELECT COUNT(*) FROM organizations WHERE is_demo = FALSE;

-- name: CreateOrganization :one
INSERT INTO organizations (name, slug, timezone, default_tax_bps, is_demo)
VALUES ($1, $2, $3, $4, $5)
RETURNING *;

-- name: GetOrganizationBySlug :one
SELECT * FROM organizations WHERE slug = $1;

-- name: GetOrganizationByID :one
SELECT * FROM organizations WHERE id = $1;

-- name: CreateUser :one
INSERT INTO users (email, password_hash, full_name, phone)
VALUES ($1, $2, $3, $4)
RETURNING *;

-- name: GetUserByEmail :one
SELECT * FROM users WHERE lower(email) = lower($1);

-- name: GetUserByID :one
SELECT * FROM users WHERE id = $1;

-- name: UpdateUserPasswordHash :exec
UPDATE users
SET password_hash = $2, updated_at = now()
WHERE id = $1;

-- name: CreateOrgMembership :one
INSERT INTO org_memberships (organization_id, user_id, role, client_id)
VALUES ($1, $2, $3, $4)
RETURNING *;

-- name: GetPrimaryMembershipByUser :one
SELECT m.organization_id, m.user_id, m.role, m.client_id,
       o.name AS org_name, o.slug AS org_slug, o.timezone AS org_timezone,
       o.default_tax_bps AS org_default_tax_bps, o.is_demo AS org_is_demo
FROM org_memberships m
JOIN organizations o ON o.id = m.organization_id
WHERE m.user_id = $1
ORDER BY m.created_at ASC
LIMIT 1;

-- name: CreateSession :one
INSERT INTO sessions (user_id, organization_id, token_hash, device_label, ip_address, expires_at)
VALUES ($1, $2, $3, $4, $5, $6)
RETURNING *;

-- name: GetActiveSessionByTokenHash :one
SELECT s.id AS session_id, s.user_id, s.organization_id, s.expires_at,
       u.email, u.full_name, u.phone, u.totp_enabled, u.is_active,
       m.role, m.client_id,
       o.name AS org_name, o.slug AS org_slug, o.timezone AS org_timezone,
       o.default_tax_bps AS org_default_tax_bps, o.is_demo AS org_is_demo
FROM sessions s
JOIN users u ON u.id = s.user_id
JOIN org_memberships m ON m.user_id = s.user_id AND m.organization_id = s.organization_id
JOIN organizations o ON o.id = s.organization_id
WHERE s.token_hash = $1
  AND s.revoked_at IS NULL
  AND s.expires_at > now()
  AND u.is_active = TRUE;

-- name: RevokeSession :exec
UPDATE sessions
SET revoked_at = now()
WHERE id = $1 AND revoked_at IS NULL;

-- name: RevokeAllUserSessions :exec
UPDATE sessions
SET revoked_at = now()
WHERE user_id = $1 AND revoked_at IS NULL;

-- name: SetUserTOTPPendingSecret :exec
UPDATE users
SET totp_secret_enc = $2, updated_at = now()
WHERE id = $1;

-- name: EnableUserTOTP :exec
UPDATE users
SET totp_enabled = TRUE, updated_at = now()
WHERE id = $1;

-- name: DisableUserTOTP :exec
UPDATE users
SET totp_enabled = FALSE, totp_secret_enc = NULL, updated_at = now()
WHERE id = $1;

-- name: DeleteUnusedRecoveryCodes :exec
DELETE FROM user_totp_recovery_codes WHERE user_id = $1;

-- name: InsertRecoveryCode :exec
INSERT INTO user_totp_recovery_codes (user_id, code_hash)
VALUES ($1, $2);

-- name: ConsumeRecoveryCode :one
UPDATE user_totp_recovery_codes
SET used_at = now()
WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL
RETURNING id;
