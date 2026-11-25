package httpapi

import (
	"context"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/peanutdevs/turfledger/api/internal/crypto"
	"github.com/peanutdevs/turfledger/api/internal/db/sqlc"
	"golang.org/x/time/rate"
)

const (
	sessionCookieName = "tl_session"
	csrfHeaderName    = "X-Requested-With"
	csrfHeaderValue   = "TurfLedger"
)

type ctxKey string

const authContextKey ctxKey = "auth_principal"

// Principal represents the authenticated session, user, and tenant scope attached to a request.
type Principal struct {
	SessionID        uuid.UUID
	UserID           uuid.UUID
	OrganizationID   uuid.UUID
	Role             sqlc.OrgRole
	ClientID         uuid.NullUUID
	Email            string
	FullName         string
	Phone            *string
	TotpEnabled      bool
	OrgName          string
	OrgSlug          string
	OrgTimezone      string
	OrgDefaultTaxBps int32
	OrgIsDemo        bool
	ViaBearer        bool
}

// PrincipalFromContext extracts the authenticated Principal from the request context.
func PrincipalFromContext(ctx context.Context) (Principal, bool) {
	p, ok := ctx.Value(authContextKey).(Principal)
	return p, ok
}

// SecurityHeaders adds defense-in-depth HTTP headers suitable for public DMZ exposure.
func SecurityHeaders(isProd bool) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			h := w.Header()
			h.Set("X-Content-Type-Options", "nosniff")
			h.Set("X-Frame-Options", "DENY")
			h.Set("Referrer-Policy", "strict-origin-when-cross-origin")
			h.Set("Permissions-Policy", "geolocation=(self), camera=(self), microphone=()")
			h.Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'")
			if isProd {
				h.Set("Strict-Transport-Security", "max-age=63072000; includeSubDomains")
			}
			next.ServeHTTP(w, r)
		})
	}
}

// RequireCSRF enforces custom header presence on cookie-authenticated mutations.
// Requests authenticated via Authorization: Bearer (Capacitor native) are exempt.
func RequireCSRF(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodGet, http.MethodHead, http.MethodOptions:
			next.ServeHTTP(w, r)
			return
		}
		if strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") {
			next.ServeHTTP(w, r)
			return
		}
		if r.Header.Get(csrfHeaderName) != csrfHeaderValue {
			writeError(w, http.StatusForbidden, "csrf_required", "missing required X-Requested-With header")
			return
		}
		next.ServeHTTP(w, r)
	})
}

// RequireAuth validates the opaque session token (cookie or Bearer) against PostgreSQL.
func (s *Server) RequireAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rawToken, viaBearer := extractSessionToken(r)
		if rawToken == "" {
			writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
			return
		}

		row, err := s.queries.GetActiveSessionByTokenHash(r.Context(), crypto.HashToken(rawToken))
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				writeError(w, http.StatusUnauthorized, "invalid_session", "session expired or invalid")
				return
			}
			s.logger.Error("lookup session failed", slog.Any("err", err))
			writeError(w, http.StatusInternalServerError, "internal_error", "unable to verify session")
			return
		}

		p := Principal{
			SessionID:        row.SessionID,
			UserID:           row.UserID,
			OrganizationID:   row.OrganizationID,
			Role:             row.Role,
			ClientID:         row.ClientID,
			Email:            row.Email,
			FullName:         row.FullName,
			Phone:            row.Phone,
			TotpEnabled:      row.TotpEnabled,
			OrgName:          row.OrgName,
			OrgSlug:          row.OrgSlug,
			OrgTimezone:      row.OrgTimezone,
			OrgDefaultTaxBps: row.OrgDefaultTaxBps,
			OrgIsDemo:        row.OrgIsDemo,
			ViaBearer:        viaBearer,
		}
		ctx := context.WithValue(r.Context(), authContextKey, p)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

// RequireRoles restricts an endpoint to specific RBAC roles (e.g., owner/admin).
func RequireRoles(allowed ...sqlc.OrgRole) func(http.Handler) http.Handler {
	set := make(map[sqlc.OrgRole]struct{}, len(allowed))
	for _, r := range allowed {
		set[r] = struct{}{}
	}
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			p, ok := PrincipalFromContext(r.Context())
			if !ok {
				writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
				return
			}
			if _, ok := set[p.Role]; !ok {
				writeError(w, http.StatusForbidden, "forbidden", "insufficient permissions")
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

func extractSessionToken(r *http.Request) (token string, viaBearer bool) {
	if auth := r.Header.Get("Authorization"); strings.HasPrefix(auth, "Bearer ") {
		t := strings.TrimSpace(strings.TrimPrefix(auth, "Bearer "))
		if t != "" {
			return t, true
		}
	}
	if c, err := r.Cookie(sessionCookieName); err == nil && c.Value != "" {
		return c.Value, false
	}
	return "", false
}

// ClientIP extracts the caller IP respecting Cloudflare / reverse proxy headers when trusted.
func ClientIP(r *http.Request, trustProxy bool) string {
	if trustProxy {
		if cfIP := strings.TrimSpace(r.Header.Get("CF-Connecting-IP")); cfIP != "" {
			return cfIP
		}
		if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
			if first, _, ok := strings.Cut(xff, ","); ok {
				return strings.TrimSpace(first)
			}
			return xff
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// ipRateLimiter provides a lightweight zero-Redis per-IP token bucket for auth endpoints.
type ipRateLimiter struct {
	mu       sync.Mutex
	visitors map[string]*visitorEntry
	r        rate.Limit
	burst    int
}

type visitorEntry struct {
	limiter  *rate.Limiter
	lastSeen time.Time
}

func newIPRateLimiter(r rate.Limit, burst int) *ipRateLimiter {
	rl := &ipRateLimiter{
		visitors: make(map[string]*visitorEntry),
		r:        r,
		burst:    burst,
	}
	go rl.cleanupLoop()
	return rl
}

func (rl *ipRateLimiter) allow(ip string) bool {
	rl.mu.Lock()
	defer rl.mu.Unlock()
	v, ok := rl.visitors[ip]
	if !ok {
		v = &visitorEntry{limiter: rate.NewLimiter(rl.r, rl.burst)}
		rl.visitors[ip] = v
	}
	v.lastSeen = time.Now()
	return v.limiter.Allow()
}

func (rl *ipRateLimiter) cleanupLoop() {
	ticker := time.NewTicker(5 * time.Minute)
	defer ticker.Stop()
	for range ticker.C {
		cutoff := time.Now().Add(-15 * time.Minute)
		rl.mu.Lock()
		for ip, v := range rl.visitors {
			if v.lastSeen.Before(cutoff) {
				delete(rl.visitors, ip)
			}
		}
		rl.mu.Unlock()
	}
}

func (s *Server) RateLimitAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ip := ClientIP(r, s.cfg.TrustedProxies)
		if !s.authLimiter.allow(ip) {
			w.Header().Set("Retry-After", "60")
			writeError(w, http.StatusTooManyRequests, "rate_limited", "too many attempts; please wait a minute")
			return
		}
		next.ServeHTTP(w, r)
	})
}
