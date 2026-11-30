package httpapi

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/peanutdevs/turfledger/api/internal/audit"
	"github.com/peanutdevs/turfledger/api/internal/crypto"
	"github.com/peanutdevs/turfledger/api/internal/db/sqlc"
	"github.com/peanutdevs/turfledger/api/internal/version"
)

const (
	demoOrgSlug   = "demo"
	demoOrgName   = "GreenEdge Lawn Care (Demo)"
	demoUserEmail = "demo@turfledger.app"
	demoUserName  = "Alex Rivera (Demo Owner)"
)

var slugSanitizer = regexp.MustCompile(`[^a-z0-9]+`)

type authUserResponse struct {
	User struct {
		ID          uuid.UUID `json:"id"`
		Email       string    `json:"email"`
		FullName    string    `json:"full_name"`
		Phone       *string   `json:"phone,omitempty"`
		TotpEnabled bool      `json:"totp_enabled"`
	} `json:"user"`
	Organization struct {
		ID            uuid.UUID `json:"id"`
		Name          string    `json:"name"`
		Slug          string    `json:"slug"`
		Timezone      string    `json:"timezone"`
		DefaultTaxBps int32     `json:"default_tax_bps"`
		IsDemo        bool      `json:"is_demo"`
	} `json:"organization"`
	Role         sqlc.OrgRole `json:"role"`
	SessionToken string       `json:"session_token,omitempty"` // Only returned for Capacitor native clients
}

func (s *Server) handleAuthStatus(w http.ResponseWriter, r *http.Request) {
	count, err := s.queries.CountNonDemoOrganizations(r.Context())
	if err != nil {
		s.logger.Error("count orgs failed", slog.Any("err", err))
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to inspect system status")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"needs_bootstrap": count == 0,
		"demo_enabled":    s.cfg.DemoModeEnabled,
		"version":         version.Value,
	})
}

type bootstrapRequest struct {
	BusinessName string `json:"business_name"`
	FullName     string `json:"full_name"`
	Email        string `json:"email"`
	Password     string `json:"password"`
	Phone        string `json:"phone"`
	Timezone     string `json:"timezone"`
}

func (s *Server) handleBootstrap(w http.ResponseWriter, r *http.Request) {
	var req bootstrapRequest
	if err := decodeJSON(w, r, &req, 16*1024); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	req.BusinessName = strings.TrimSpace(req.BusinessName)
	req.FullName = strings.TrimSpace(req.FullName)
	req.Email = strings.ToLower(strings.TrimSpace(req.Email))
	req.Timezone = strings.TrimSpace(req.Timezone)
	if req.Timezone == "" {
		req.Timezone = "America/Chicago"
	}

	if req.BusinessName == "" || req.FullName == "" || !strings.Contains(req.Email, "@") {
		writeError(w, http.StatusBadRequest, "validation_error", "business_name, full_name, and valid email are required")
		return
	}
	passHash, err := crypto.HashPassword(req.Password)
	if err != nil {
		writeError(w, http.StatusBadRequest, "weak_password", err.Error())
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	q := s.queries.WithTx(tx)

	existing, err := q.CountNonDemoOrganizations(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to verify bootstrap state")
		return
	}
	if existing > 0 {
		writeError(w, http.StatusConflict, "already_bootstrapped", "owner workspace is already initialized; please sign in")
		return
	}

	slug := makeSlug(req.BusinessName)
	if slug == "" || slug == demoOrgSlug {
		slug = "owner-org"
	}
	org, err := q.CreateOrganization(r.Context(), sqlc.CreateOrganizationParams{
		Name:          req.BusinessName,
		Slug:          slug,
		Timezone:      req.Timezone,
		DefaultTaxBps: 0,
		IsDemo:        false,
	})
	if err != nil {
		s.logger.Error("bootstrap create org failed", slog.Any("err", err))
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to create organization")
		return
	}

	var phonePtr *string
	if p := strings.TrimSpace(req.Phone); p != "" {
		phonePtr = &p
	}
	user, err := q.CreateUser(r.Context(), sqlc.CreateUserParams{
		Email:        req.Email,
		PasswordHash: passHash,
		FullName:     req.FullName,
		Phone:        phonePtr,
	})
	if err != nil {
		s.logger.Error("bootstrap create user failed", slog.Any("err", err))
		writeError(w, http.StatusConflict, "email_exists", "an account with that email already exists")
		return
	}

	if _, err := q.CreateOrgMembership(r.Context(), sqlc.CreateOrgMembershipParams{
		OrganizationID: org.ID,
		UserID:         user.ID,
		Role:           sqlc.OrgRoleOwner,
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to create owner membership")
		return
	}

	ip := ClientIP(r, s.cfg.TrustedProxies)
	if err := audit.Record(r.Context(), q, audit.Entry{
		OrganizationID: org.ID,
		ActorUserID:    uuid.NullUUID{UUID: user.ID, Valid: true},
		ActorRole:      string(sqlc.OrgRoleOwner),
		EntityType:     "organization",
		EntityID:       org.ID,
		Action:         "organization.bootstrapped",
		After:          map[string]any{"name": org.Name, "slug": org.Slug, "owner_email": user.Email},
		IPAddress:      ip,
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to record audit log")
		return
	}

	rawToken, err := s.createSessionTx(r.Context(), q, user.ID, org.ID, r.UserAgent(), ip)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to create session")
		return
	}

	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to finalize bootstrap")
		return
	}

	s.setSessionCookie(w, rawToken)
	writeJSON(w, http.StatusCreated, buildAuthResponse(user, org, sqlc.OrgRoleOwner, rawToken, r))
}

type loginRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
	TotpCode string `json:"totp_code"`
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	var req loginRequest
	if err := decodeJSON(w, r, &req, 16*1024); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	email := strings.ToLower(strings.TrimSpace(req.Email))
	if email == "" || req.Password == "" {
		writeError(w, http.StatusBadRequest, "validation_error", "email and password are required")
		return
	}

	user, err := s.queries.GetUserByEmail(r.Context(), email)
	if err != nil || !user.IsActive {
		writeError(w, http.StatusUnauthorized, "invalid_credentials", "invalid email or password")
		return
	}

	ok, err := crypto.VerifyPassword(req.Password, user.PasswordHash)
	if err != nil || !ok {
		writeError(w, http.StatusUnauthorized, "invalid_credentials", "invalid email or password")
		return
	}

	// Enforce TOTP 2FA if enabled for this account.
	if user.TotpEnabled {
		code := strings.TrimSpace(req.TotpCode)
		if code == "" {
			writeJSON(w, http.StatusUnauthorized, map[string]any{
				"error":         "two-factor authentication code required",
				"code":          "totp_required",
				"totp_required": true,
			})
			return
		}
		secretBytes, err := crypto.DecryptAESGCM(s.cfg.EncKey, user.TotpSecretEnc)
		if err != nil {
			s.logger.Error("decrypt totp secret failed", slog.Any("err", err))
			writeError(w, http.StatusInternalServerError, "internal_error", "unable to verify 2FA")
			return
		}
		valid := crypto.ValidateTOTP(code, string(secretBytes))
		if !valid {
			// Fall back to single-use recovery code.
			if _, recErr := s.queries.ConsumeRecoveryCode(r.Context(), sqlc.ConsumeRecoveryCodeParams{
				UserID:   user.ID,
				CodeHash: crypto.HashRecoveryCode(code),
			}); recErr != nil {
				writeError(w, http.StatusUnauthorized, "invalid_totp", "invalid authenticator or recovery code")
				return
			}
		}
	}

	membership, err := s.queries.GetPrimaryMembershipByUser(r.Context(), user.ID)
	if err != nil {
		writeError(w, http.StatusForbidden, "no_organization", "account is not assigned to an organization")
		return
	}

	ip := ClientIP(r, s.cfg.TrustedProxies)
	rawToken, err := s.createSessionTx(r.Context(), s.queries, user.ID, membership.OrganizationID, r.UserAgent(), ip)
	if err != nil {
		s.logger.Error("create session failed", slog.Any("err", err))
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to create session")
		return
	}

	_ = audit.Record(r.Context(), s.queries, audit.Entry{
		OrganizationID: membership.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: user.ID, Valid: true},
		ActorRole:      string(membership.Role),
		EntityType:     "session",
		EntityID:       user.ID,
		Action:         "auth.login",
		IPAddress:      ip,
	})

	org := sqlc.Organization{
		ID:            membership.OrganizationID,
		Name:          membership.OrgName,
		Slug:          membership.OrgSlug,
		Timezone:      membership.OrgTimezone,
		DefaultTaxBps: membership.OrgDefaultTaxBps,
		IsDemo:        membership.OrgIsDemo,
	}
	s.setSessionCookie(w, rawToken)
	writeJSON(w, http.StatusOK, buildAuthResponse(user, org, membership.Role, rawToken, r))
}

func (s *Server) handleDemoLogin(w http.ResponseWriter, r *http.Request) {
	if !s.cfg.DemoModeEnabled {
		writeError(w, http.StatusNotFound, "demo_disabled", "live portfolio demo is disabled")
		return
	}

	user, org, err := s.ensureDemoWorkspace(r.Context())
	if err != nil {
		s.logger.Error("ensure demo workspace failed", slog.Any("err", err))
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to initialize demo workspace")
		return
	}
	if err := s.seedDemoCRMIfEmpty(r.Context(), org.ID, user.ID); err != nil {
		s.logger.Error("seed demo CRM failed", slog.Any("err", err))
	}

	ip := ClientIP(r, s.cfg.TrustedProxies)
	rawToken, err := s.createSessionTx(r.Context(), s.queries, user.ID, org.ID, r.UserAgent(), ip)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start demo session")
		return
	}

	s.setSessionCookie(w, rawToken)
	writeJSON(w, http.StatusOK, buildAuthResponse(user, org, sqlc.OrgRoleOwner, rawToken, r))
}

func (s *Server) ensureDemoWorkspace(ctx context.Context) (sqlc.User, sqlc.Organization, error) {
	org, err := s.queries.GetOrganizationBySlug(ctx, demoOrgSlug)
	if err == nil {
		user, uErr := s.queries.GetUserByEmail(ctx, demoUserEmail)
		if uErr == nil {
			return user, org, nil
		}
	}
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return sqlc.User{}, sqlc.Organization{}, err
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return sqlc.User{}, sqlc.Organization{}, err
	}
	defer tx.Rollback(ctx)
	q := s.queries.WithTx(tx)

	org, err = q.GetOrganizationBySlug(ctx, demoOrgSlug)
	if errors.Is(err, pgx.ErrNoRows) {
		org, err = q.CreateOrganization(ctx, sqlc.CreateOrganizationParams{
			Name:          demoOrgName,
			Slug:          demoOrgSlug,
			Timezone:      "America/Chicago",
			DefaultTaxBps: 0,
			IsDemo:        true,
		})
	}
	if err != nil {
		return sqlc.User{}, sqlc.Organization{}, err
	}

	user, err := q.GetUserByEmail(ctx, demoUserEmail)
	if errors.Is(err, pgx.ErrNoRows) {
		// Unusable random password; demo login uses this dedicated endpoint.
		rawPass, _, pErr := crypto.GenerateOpaqueToken()
		if pErr != nil {
			return sqlc.User{}, sqlc.Organization{}, pErr
		}
		hash, hErr := crypto.HashPassword(rawPass)
		if hErr != nil {
			return sqlc.User{}, sqlc.Organization{}, hErr
		}
		user, err = q.CreateUser(ctx, sqlc.CreateUserParams{
			Email:        demoUserEmail,
			PasswordHash: hash,
			FullName:     demoUserName,
		})
		if err != nil {
			return sqlc.User{}, sqlc.Organization{}, err
		}
		if _, err = q.CreateOrgMembership(ctx, sqlc.CreateOrgMembershipParams{
			OrganizationID: org.ID,
			UserID:         user.ID,
			Role:           sqlc.OrgRoleOwner,
		}); err != nil {
			return sqlc.User{}, sqlc.Organization{}, err
		}
	} else if err != nil {
		return sqlc.User{}, sqlc.Organization{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return sqlc.User{}, sqlc.Organization{}, err
	}
	return user, org, nil
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	p, ok := PrincipalFromContext(r.Context())
	if ok {
		_ = s.queries.RevokeSession(r.Context(), p.SessionID)
	}
	s.clearSessionCookie(w)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	var resp authUserResponse
	resp.User.ID = p.UserID
	resp.User.Email = p.Email
	resp.User.FullName = p.FullName
	resp.User.Phone = p.Phone
	resp.User.TotpEnabled = p.TotpEnabled
	resp.Organization.ID = p.OrganizationID
	resp.Organization.Name = p.OrgName
	resp.Organization.Slug = p.OrgSlug
	resp.Organization.Timezone = p.OrgTimezone
	resp.Organization.DefaultTaxBps = p.OrgDefaultTaxBps
	resp.Organization.IsDemo = p.OrgIsDemo
	resp.Role = p.Role
	writeJSON(w, http.StatusOK, resp)
}

type changePasswordRequest struct {
	CurrentPassword string `json:"current_password"`
	NewPassword     string `json:"new_password"`
}

func (s *Server) handleChangePassword(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	if p.OrgIsDemo {
		writeError(w, http.StatusForbidden, "demo_restricted", "password changes are disabled in the demo sandbox")
		return
	}
	var req changePasswordRequest
	if err := decodeJSON(w, r, &req, 8*1024); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	if len(req.NewPassword) < 8 {
		writeError(w, http.StatusBadRequest, "validation_error", "new_password must be at least 8 characters")
		return
	}
	user, err := s.queries.GetUserByID(r.Context(), p.UserID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load account")
		return
	}
	ok, err := crypto.VerifyPassword(req.CurrentPassword, user.PasswordHash)
	if err != nil || !ok {
		writeError(w, http.StatusUnauthorized, "invalid_credentials", "current password is incorrect")
		return
	}
	hash, err := crypto.HashPassword(req.NewPassword)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to hash new password")
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	q := s.queries.WithTx(tx)

	if err := q.UpdateUserPasswordHash(r.Context(), sqlc.UpdateUserPasswordHashParams{
		ID:           p.UserID,
		PasswordHash: hash,
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to update password")
		return
	}
	if err := audit.Record(r.Context(), q, audit.Entry{
		OrganizationID: p.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "user",
		EntityID:       p.UserID,
		Action:         "user.password_changed",
		After:          map[string]bool{"password_changed": true},
		IPAddress:      ClientIP(r, s.cfg.TrustedProxies),
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to record audit log")
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit password change")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleTOTPSetup(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	if p.OrgIsDemo {
		writeError(w, http.StatusForbidden, "demo_restricted", "2FA changes are disabled in the public demo sandbox")
		return
	}
	secret, otpURL, err := crypto.GenerateTOTP("TurfLedger", p.Email)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to generate 2FA secret")
		return
	}
	enc, err := crypto.EncryptAESGCM(s.cfg.EncKey, []byte(secret))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to protect 2FA secret")
		return
	}
	if err := s.queries.SetUserTOTPPendingSecret(r.Context(), sqlc.SetUserTOTPPendingSecretParams{
		ID:            p.UserID,
		TotpSecretEnc: enc,
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to save 2FA setup")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{
		"secret":      secret,
		"otpauth_url": otpURL,
	})
}

type totpCodeRequest struct {
	Code string `json:"code"`
}

func (s *Server) handleTOTPConfirm(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	if p.OrgIsDemo {
		writeError(w, http.StatusForbidden, "demo_restricted", "2FA changes are disabled in the public demo sandbox")
		return
	}
	var req totpCodeRequest
	if err := decodeJSON(w, r, &req, 4*1024); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}

	user, err := s.queries.GetUserByID(r.Context(), p.UserID)
	if err != nil || len(user.TotpSecretEnc) == 0 {
		writeError(w, http.StatusBadRequest, "totp_not_initialized", "run 2FA setup first")
		return
	}
	secretBytes, err := crypto.DecryptAESGCM(s.cfg.EncKey, user.TotpSecretEnc)
	if err != nil || !crypto.ValidateTOTP(req.Code, string(secretBytes)) {
		writeError(w, http.StatusUnauthorized, "invalid_totp", "invalid 6-digit authenticator code")
		return
	}

	plainCodes, hashes, err := crypto.GenerateRecoveryCodes(8)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to generate recovery codes")
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	q := s.queries.WithTx(tx)

	if err := q.EnableUserTOTP(r.Context(), p.UserID); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to enable 2FA")
		return
	}
	if err := q.DeleteUnusedRecoveryCodes(r.Context(), p.UserID); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to reset recovery codes")
		return
	}
	for _, h := range hashes {
		if err := q.InsertRecoveryCode(r.Context(), sqlc.InsertRecoveryCodeParams{
			UserID:   p.UserID,
			CodeHash: h,
		}); err != nil {
			writeError(w, http.StatusInternalServerError, "internal_error", "failed to store recovery codes")
			return
		}
	}
	_ = audit.Record(r.Context(), q, audit.Entry{
		OrganizationID: p.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "user",
		EntityID:       p.UserID,
		Action:         "auth.totp_enabled",
		IPAddress:      ClientIP(r, s.cfg.TrustedProxies),
	})

	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit 2FA")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"totp_enabled":   true,
		"recovery_codes": plainCodes,
	})
}

func (s *Server) handleTOTPDisable(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	if p.OrgIsDemo {
		writeError(w, http.StatusForbidden, "demo_restricted", "2FA changes are disabled in the public demo sandbox")
		return
	}
	var req totpCodeRequest
	if err := decodeJSON(w, r, &req, 4*1024); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}

	user, err := s.queries.GetUserByID(r.Context(), p.UserID)
	if err != nil || !user.TotpEnabled {
		writeError(w, http.StatusBadRequest, "totp_not_enabled", "2FA is not currently enabled")
		return
	}
	secretBytes, err := crypto.DecryptAESGCM(s.cfg.EncKey, user.TotpSecretEnc)
	if err != nil || !crypto.ValidateTOTP(req.Code, string(secretBytes)) {
		writeError(w, http.StatusUnauthorized, "invalid_totp", "invalid 6-digit authenticator code")
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	q := s.queries.WithTx(tx)

	if err := q.DisableUserTOTP(r.Context(), p.UserID); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to disable 2FA")
		return
	}
	_ = q.DeleteUnusedRecoveryCodes(r.Context(), p.UserID)
	_ = audit.Record(r.Context(), q, audit.Entry{
		OrganizationID: p.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "user",
		EntityID:       p.UserID,
		Action:         "auth.totp_disabled",
		IPAddress:      ClientIP(r, s.cfg.TrustedProxies),
	})
	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit 2FA disable")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"totp_enabled": false})
}

func (s *Server) handleListRecentAuditLogs(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	logs, err := s.queries.ListRecentAuditLogs(r.Context(), sqlc.ListRecentAuditLogsParams{
		OrganizationID: p.OrganizationID,
		Limit:          50,
	})
	if err != nil {
		s.logger.Error("list audit logs failed", slog.Any("err", err))
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load audit logs")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": logs})
}

func (s *Server) createSessionTx(ctx context.Context, q *sqlc.Queries, userID, orgID uuid.UUID, userAgent, ip string) (string, error) {
	raw, hash, err := crypto.GenerateOpaqueToken()
	if err != nil {
		return "", err
	}
	var uaPtr, ipPtr *string
	if ua := strings.TrimSpace(userAgent); ua != "" {
		if len(ua) > 180 {
			ua = ua[:180]
		}
		uaPtr = &ua
	}
	if ip != "" {
		ipPtr = &ip
	}
	_, err = q.CreateSession(ctx, sqlc.CreateSessionParams{
		UserID:         userID,
		OrganizationID: orgID,
		TokenHash:      hash,
		DeviceLabel:    uaPtr,
		IpAddress:      ipPtr,
		ExpiresAt:      time.Now().Add(s.cfg.SessionTTL),
	})
	if err != nil {
		return "", err
	}
	return raw, nil
}

func (s *Server) setSessionCookie(w http.ResponseWriter, rawToken string) {
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    rawToken,
		Path:     "/",
		HttpOnly: true,
		Secure:   s.cfg.IsProd(),
		SameSite: http.SameSiteLaxMode,
		MaxAge:   int(s.cfg.SessionTTL.Seconds()),
	})
}

func (s *Server) clearSessionCookie(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		Secure:   s.cfg.IsProd(),
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
	})
}

func buildAuthResponse(user sqlc.User, org sqlc.Organization, role sqlc.OrgRole, rawToken string, r *http.Request) authUserResponse {
	var resp authUserResponse
	resp.User.ID = user.ID
	resp.User.Email = user.Email
	resp.User.FullName = user.FullName
	resp.User.Phone = user.Phone
	resp.User.TotpEnabled = user.TotpEnabled
	resp.Organization.ID = org.ID
	resp.Organization.Name = org.Name
	resp.Organization.Slug = org.Slug
	resp.Organization.Timezone = org.Timezone
	resp.Organization.DefaultTaxBps = org.DefaultTaxBps
	resp.Organization.IsDemo = org.IsDemo
	resp.Role = role
	if strings.EqualFold(r.Header.Get("X-Client-Platform"), "capacitor") {
		resp.SessionToken = rawToken
	}
	return resp
}

func makeSlug(name string) string {
	s := strings.ToLower(strings.TrimSpace(name))
	s = slugSanitizer.ReplaceAllString(s, "-")
	return strings.Trim(s, "-")
}
