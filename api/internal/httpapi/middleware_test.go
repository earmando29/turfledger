package httpapi

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"golang.org/x/time/rate"
)

func TestRequireCSRF(t *testing.T) {
	okHandler := RequireCSRF(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	// GET allowed without header
	rec := httptest.NewRecorder()
	okHandler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET expected 200, got %d", rec.Code)
	}

	// POST without header rejected
	rec = httptest.NewRecorder()
	okHandler.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/v1/auth/logout", nil))
	if rec.Code != http.StatusForbidden {
		t.Fatalf("POST without CSRF header expected 403, got %d", rec.Code)
	}

	// POST with X-Requested-With allowed
	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/logout", nil)
	req.Header.Set(csrfHeaderName, csrfHeaderValue)
	rec = httptest.NewRecorder()
	okHandler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("POST with CSRF header expected 200, got %d", rec.Code)
	}

	// POST with Authorization Bearer (Capacitor) allowed without CSRF header
	req = httptest.NewRequest(http.MethodPost, "/api/v1/auth/logout", nil)
	req.Header.Set("Authorization", "Bearer some-token")
	rec = httptest.NewRecorder()
	okHandler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("POST with Bearer expected 200, got %d", rec.Code)
	}
}

func TestSecurityHeaders(t *testing.T) {
	h := SecurityHeaders(true)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))

	for _, hdr := range []string{"X-Content-Type-Options", "X-Frame-Options", "Content-Security-Policy", "Strict-Transport-Security"} {
		if rec.Header().Get(hdr) == "" {
			t.Fatalf("missing security header %s", hdr)
		}
	}
}

func TestIPRateLimiter(t *testing.T) {
	rl := newIPRateLimiter(rate.Limit(0.1), 2)
	if !rl.allow("203.0.113.10") || !rl.allow("203.0.113.10") {
		t.Fatal("first 2 burst requests should pass")
	}
	if rl.allow("203.0.113.10") {
		t.Fatal("3rd immediate request should be rate limited")
	}
	if !rl.allow("203.0.113.11") {
		t.Fatal("distinct IP should have independent bucket")
	}
}

func TestClientIPProxyExtraction(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.RemoteAddr = "172.20.0.2:41234"
	req.Header.Set("CF-Connecting-IP", "198.51.100.7")
	if got := ClientIP(req, true); got != "198.51.100.7" {
		t.Fatalf("expected CF-Connecting-IP, got %s", got)
	}
	if got := ClientIP(req, false); got != "172.20.0.2" {
		t.Fatalf("expected RemoteAddr when untrusted, got %s", got)
	}
}
