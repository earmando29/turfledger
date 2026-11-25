package webembed

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestHandlerServesIndexAndSPAFallback(t *testing.T) {
	h := Handler()

	// Root serves index.html with no-cache
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("root expected 200, got %d", rec.Code)
	}
	if !strings.Contains(rec.Header().Get("Content-Type"), "text/html") {
		t.Fatalf("expected text/html content type, got %q", rec.Header().Get("Content-Type"))
	}
	if rec.Header().Get("Cache-Control") != "no-cache" {
		t.Fatalf("expected no-cache on index.html, got %q", rec.Header().Get("Cache-Control"))
	}

	// Client-side SPA route falls back to index.html
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/clients/123/ledger", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("SPA route expected 200, got %d", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "TurfLedger") {
		t.Fatal("expected SPA fallback body to include TurfLedger")
	}
}
