package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/peanutdevs/turfledger/api/internal/config"
	"github.com/peanutdevs/turfledger/api/internal/crypto"
	"github.com/peanutdevs/turfledger/api/internal/db"
	"github.com/peanutdevs/turfledger/api/internal/db/sqlc"
	"github.com/peanutdevs/turfledger/api/internal/storage"
)

func TestValidatePropertyReq(t *testing.T) {
	day := int16(2)
	req := upsertPropertyRequest{
		AddressLine1:      "100 Main St",
		City:              "Austin",
		State:             "TX",
		PostalCode:        "78701",
		DefaultRateCents:  6500,
		DefaultServiceDay: &day,
		Status:            "active",
	}
	status, order, errMsg := validatePropertyReq(&req)
	if errMsg != "" || status != sqlc.PropertyStatusActive || order != 1000 {
		t.Fatalf("expected valid property, got status=%q order=%d err=%q", status, order, errMsg)
	}

	badDay := int16(9)
	req.DefaultServiceDay = &badDay
	if _, _, errMsg := validatePropertyReq(&req); errMsg == "" {
		t.Fatal("expected validation error for out-of-range service day")
	}

	req.DefaultServiceDay = &day
	req.DefaultRateCents = -100
	if _, _, errMsg := validatePropertyReq(&req); errMsg == "" {
		t.Fatal("expected validation error for negative rate")
	}
}

func TestCRMTenantIsolationAndAuditImmutability(t *testing.T) {
	dbURL := os.Getenv("TEST_DATABASE_URL")
	if dbURL == "" {
		t.Skip("set TEST_DATABASE_URL to run PostgreSQL integration tests")
	}

	ctx := context.Background()
	pool, err := db.Connect(ctx, dbURL)
	if err != nil {
		t.Fatalf("connect test db: %v", err)
	}
	defer pool.Close()

	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatalf("migrate test db: %v", err)
	}

	store, err := storage.NewLocalFSStore(t.TempDir())
	if err != nil {
		t.Fatalf("local store: %v", err)
	}

	cfg := config.Config{
		Env:             "test",
		EncKey:          make([]byte, 32),
		DemoModeEnabled: false,
		TrustedProxies:  false,
		SessionTTL:      time.Hour,
	}
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	srv := NewServer(cfg, pool, store, logger)

	q := sqlc.New(pool)

	createTenant := func(tag string) (orgID uuid.UUID, bearerToken string) {
		slug := "test-" + tag + "-" + uuid.NewString()[:8]
		org, err := q.CreateOrganization(ctx, sqlc.CreateOrganizationParams{
			Name:          "Test Org " + tag,
			Slug:          slug,
			Timezone:      "America/Chicago",
			DefaultTaxBps: 0,
			IsDemo:        false,
		})
		if err != nil {
			t.Fatalf("create org %s: %v", tag, err)
		}
		hash, err := crypto.HashPassword("TestPass123!")
		if err != nil {
			t.Fatalf("hash pass: %v", err)
		}
		user, err := q.CreateUser(ctx, sqlc.CreateUserParams{
			Email:        slug + "@example.com",
			PasswordHash: hash,
			FullName:     "Owner " + tag,
		})
		if err != nil {
			t.Fatalf("create user %s: %v", tag, err)
		}
		if _, err := q.CreateOrgMembership(ctx, sqlc.CreateOrgMembershipParams{
			OrganizationID: org.ID,
			UserID:         user.ID,
			Role:           sqlc.OrgRoleOwner,
		}); err != nil {
			t.Fatalf("create membership: %v", err)
		}
		raw, err := srv.createSessionTx(ctx, q, user.ID, org.ID, "go-test", "127.0.0.1")
		if err != nil {
			t.Fatalf("create session: %v", err)
		}
		t.Cleanup(func() {
			// Delete user & org (note: audit_logs immutability trigger blocks DELETE on audit_logs,
			// so disable trigger only in cleanup? No — verify trigger first, then leave or isolate in test schema!)
			_, _ = pool.Exec(context.Background(), "DELETE FROM sessions WHERE organization_id = $1", org.ID)
			_, _ = pool.Exec(context.Background(), "DELETE FROM properties WHERE organization_id = $1", org.ID)
			_, _ = pool.Exec(context.Background(), "DELETE FROM clients WHERE organization_id = $1", org.ID)
			_, _ = pool.Exec(context.Background(), "DELETE FROM service_catalog WHERE organization_id = $1", org.ID)
			_, _ = pool.Exec(context.Background(), "DELETE FROM org_memberships WHERE organization_id = $1", org.ID)
			_, _ = pool.Exec(context.Background(), "DELETE FROM users WHERE id = $1", user.ID)
		})
		return org.ID, raw
	}

	orgA, tokenA := createTenant("a")
	_, tokenB := createTenant("b")

	doReq := func(token, method, path string, body any) *httptest.ResponseRecorder {
		var buf bytes.Buffer
		if body != nil {
			_ = json.NewEncoder(&buf).Encode(body)
		}
		req := httptest.NewRequest(method, path, &buf)
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)
		return rec
	}

	// 1. Org A creates a client
	rec := doReq(tokenA, http.MethodPost, "/api/v1/clients", map[string]any{
		"full_name":         "Jordan Lee",
		"phone":             "512-555-0101",
		"preferred_contact": "sms",
		"billing_notes":     "Check on 1st Friday",
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("create client expected 201, got %d: %s", rec.Code, rec.Body.String())
	}
	var createdClient sqlc.Client
	if err := json.Unmarshal(rec.Body.Bytes(), &createdClient); err != nil {
		t.Fatalf("decode client: %v", err)
	}

	// 2. Org A adds a property with dog warning + gate code
	rec = doReq(tokenA, http.MethodPost, "/api/v1/clients/"+createdClient.ID.String()+"/properties", map[string]any{
		"label":              "Main House",
		"address_line1":      "900 Pine St",
		"city":               "Austin",
		"state":              "TX",
		"postal_code":        "78702",
		"gate_code":          "9981#",
		"has_dog_warning":    true,
		"hazard_notes":       "Husky in back yard",
		"default_rate_cents": 6000,
		"status":             "active",
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("create property expected 201, got %d: %s", rec.Code, rec.Body.String())
	}
	var createdProp sqlc.Property
	if err := json.Unmarshal(rec.Body.Bytes(), &createdProp); err != nil {
		t.Fatalf("decode property: %v", err)
	}

	// 3. Cross-tenant isolation: Org B MUST NOT read or mutate Org A's client or property
	if r := doReq(tokenB, http.MethodGet, "/api/v1/clients/"+createdClient.ID.String(), nil); r.Code != http.StatusNotFound {
		t.Fatalf("tenant isolation failed on GET client: got %d, want 404", r.Code)
	}
	if r := doReq(tokenB, http.MethodPost, "/api/v1/clients/"+createdClient.ID.String()+"/properties", map[string]any{
		"address_line1":      "Intruder Ln",
		"city":               "Austin",
		"state":              "TX",
		"postal_code":        "78702",
		"default_rate_cents": 100,
	}); r.Code != http.StatusNotFound {
		t.Fatalf("tenant isolation failed on POST property: got %d, want 404", r.Code)
	}
	if r := doReq(tokenB, http.MethodPatch, "/api/v1/properties/"+createdProp.ID.String(), map[string]any{
		"address_line1":      "Tampered",
		"city":               "Austin",
		"state":              "TX",
		"postal_code":        "78702",
		"default_rate_cents": 1,
	}); r.Code != http.StatusNotFound {
		t.Fatalf("tenant isolation failed on PATCH property: got %d, want 404", r.Code)
	}

	// 4. Verify audit logs recorded both client.created & property.created
	logs, err := q.ListRecentAuditLogs(ctx, sqlc.ListRecentAuditLogsParams{
		OrganizationID: orgA,
		Limit:          10,
	})
	if err != nil {
		t.Fatalf("list audit logs: %v", err)
	}
	if len(logs) < 2 {
		t.Fatalf("expected at least 2 audit logs for Org A, got %d", len(logs))
	}

	// 5. Verify PostgreSQL immutability trigger blocks UPDATE and DELETE on audit_logs
	if _, err := pool.Exec(ctx, "UPDATE audit_logs SET note = 'tampered' WHERE id = $1", logs[0].ID); err == nil {
		t.Fatal("expected PostgreSQL trigger to block UPDATE on audit_logs")
	}
	if _, err := pool.Exec(ctx, "DELETE FROM audit_logs WHERE id = $1", logs[0].ID); err == nil {
		t.Fatal("expected PostgreSQL trigger to block DELETE on audit_logs")
	}
}
