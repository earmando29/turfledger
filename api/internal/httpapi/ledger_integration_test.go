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

func TestLedgerFIFOAllocationVoidRainUndoCSVAndBackup(t *testing.T) {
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
		Env:        "test",
		EncKey:     make([]byte, 32),
		SessionTTL: time.Hour,
	}
	srv := NewServer(cfg, pool, store, slog.New(slog.NewTextHandler(io.Discard, nil)))
	q := sqlc.New(pool)

	slug := "ledger-test-" + uuid.NewString()[:8]
	org, err := q.CreateOrganization(ctx, sqlc.CreateOrganizationParams{
		Name:     "Ledger Test Org",
		Slug:     slug,
		Timezone: "America/Chicago",
	})
	if err != nil {
		t.Fatalf("create org: %v", err)
	}
	hash, _ := crypto.HashPassword("TestPass123!")
	user, _ := q.CreateUser(ctx, sqlc.CreateUserParams{
		Email:        slug + "@example.com",
		PasswordHash: hash,
		FullName:     "Ledger Owner",
	})
	_, _ = q.CreateOrgMembership(ctx, sqlc.CreateOrgMembershipParams{
		OrganizationID: org.ID,
		UserID:         user.ID,
		Role:           sqlc.OrgRoleOwner,
	})
	token, _ := srv.createSessionTx(ctx, q, user.ID, org.ID, "go-test", "127.0.0.1")

	doReq := func(method, path string, body any) *httptest.ResponseRecorder {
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

	// 1. CSV Import with 1 clean row (skip_geocode=true) and 1 incomplete row -> Resolution Queue!
	csvPayload := "client_name,phone,address,city,state,zip,rate,frequency\n" +
		"Alice Green,512-555-0100,100 Oak St,Austin,TX,78701,60.00,weekly\n" +
		"Broken Row,512-555-0101,999 Missing Zip,,, ,bad_rate,\n"

	rec := doReq(http.MethodPost, "/api/v1/import/csv", map[string]any{
		"filename":     "clients.csv",
		"csv_text":     csvPayload,
		"skip_geocode": true,
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("csv import failed: %d %s", rec.Code, rec.Body.String())
	}
	var impResp struct {
		ImportedClients      int `json:"imported_clients"`
		ImportedProperties   int `json:"imported_properties"`
		ImportedSchedules    int `json:"imported_schedules"`
		NeedsResolutionCount int `json:"needs_resolution_count"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &impResp)
	if impResp.ImportedClients != 1 || impResp.ImportedProperties != 1 || impResp.NeedsResolutionCount != 1 {
		t.Fatalf("unexpected csv summary: %+v", impResp)
	}

	// Verify pending resolution item exists
	rec = doReq(http.MethodGet, "/api/v1/import/resolutions", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("list resolutions: %d", rec.Code)
	}
	var resList struct {
		Items []sqlc.ImportResolutionItem `json:"items"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &resList)
	if len(resList.Items) != 1 {
		t.Fatalf("expected 1 resolution item, got %d", len(resList.Items))
	}

	// 2. Create 2 completed jobs ($60 each = $120) and pay with 1 lump-sum $150 check (FIFO + $30 credit)
	clientsRec := doReq(http.MethodGet, "/api/v1/clients", nil)
	var cList struct {
		Items []sqlc.ListClientsRow `json:"items"`
	}
	_ = json.Unmarshal(clientsRec.Body.Bytes(), &cList)
	clientID := cList.Items[0].ID

	props, _ := q.ListPropertiesByClient(ctx, sqlc.ListPropertiesByClientParams{
		OrganizationID: org.ID,
		ClientID:       clientID,
	})
	propID := props[0].ID

	today := orgTodayDate("America/Chicago")
	d1 := today.AddDate(0, 0, -7).Format("2006-01-02")
	d2 := today.Format("2006-01-02")

	createAndComplete := func(dt string) uuid.UUID {
		r := doReq(http.MethodPost, "/api/v1/jobs", map[string]any{
			"property_id":    propID.String(),
			"scheduled_date": dt,
			"description":    "Standard Mow",
			"price_cents":    6000,
		})
		if r.Code != http.StatusCreated {
			t.Fatalf("create job: %d %s", r.Code, r.Body.String())
		}
		var jb sqlc.Job
		_ = json.Unmarshal(r.Body.Bytes(), &jb)

		r2 := doReq(http.MethodPost, "/api/v1/jobs/"+jb.ID.String()+"/status", map[string]any{
			"status": "completed",
		})
		if r2.Code != http.StatusOK {
			t.Fatalf("complete job: %d %s", r2.Code, r2.Body.String())
		}
		return jb.ID
	}

	job1 := createAndComplete(d1)
	_ = createAndComplete(d2)

	// Record $150 check with auto FIFO allocation -> pays both $60 jobs + leaves $30 unallocated credit!
	payRec := doReq(http.MethodPost, "/api/v1/payments", map[string]any{
		"client_id":          clientID.String(),
		"amount_cents":       15000,
		"method":             "check",
		"reference_number":   "Check #1042",
		"auto_allocate_fifo": true,
	})
	if payRec.Code != http.StatusCreated {
		t.Fatalf("record payment: %d %s", payRec.Code, payRec.Body.String())
	}
	var payResp struct {
		Payment           sqlc.Payment             `json:"payment"`
		Allocations       []sqlc.PaymentAllocation `json:"allocations"`
		UnallocatedCredit int64                    `json:"unallocated_credit"`
	}
	_ = json.Unmarshal(payRec.Body.Bytes(), &payResp)
	if len(payResp.Allocations) != 2 || payResp.UnallocatedCredit != 3000 {
		t.Fatalf("expected 2 FIFO allocations + 3000 credit, got allocs=%d credit=%d", len(payResp.Allocations), payResp.UnallocatedCredit)
	}

	// Guardrail: Reverting a paid completed job MUST be blocked (409) until payment is voided!
	revBlocked := doReq(http.MethodPost, "/api/v1/jobs/"+job1.String()+"/status", map[string]any{
		"status": "scheduled",
	})
	if revBlocked.Code != http.StatusConflict {
		t.Fatalf("expected 409 reverting paid job, got %d", revBlocked.Code)
	}

	// Void the payment -> balance due returns to $120!
	voidRec := doReq(http.MethodPost, "/api/v1/payments/"+payResp.Payment.ID.String()+"/void", map[string]any{
		"reason": "Bounced check",
	})
	if voidRec.Code != http.StatusOK {
		t.Fatalf("void payment: %d %s", voidRec.Code, voidRec.Body.String())
	}

	ledgerRec := doReq(http.MethodGet, "/api/v1/clients/"+clientID.String()+"/ledger", nil)
	var ledgerResp struct {
		Summary struct {
			BalanceDueCents int64 `json:"balance_due_cents"`
		} `json:"summary"`
	}
	_ = json.Unmarshal(ledgerRec.Body.Bytes(), &ledgerResp)
	if ledgerResp.Summary.BalanceDueCents != 12000 {
		t.Fatalf("expected 12000 balance due after void, got %d", ledgerResp.Summary.BalanceDueCents)
	}

	// 3. Rain Push + Undo Rain Push revert test
	d3 := today.AddDate(0, 0, 2).Format("2006-01-02")
	d4 := today.AddDate(0, 0, 3).Format("2006-01-02")
	rJob := doReq(http.MethodPost, "/api/v1/jobs", map[string]any{
		"property_id":    propID.String(),
		"scheduled_date": d3,
		"description":    "Rain Test Cut",
		"price_cents":    6000,
	})
	if rJob.Code != http.StatusCreated {
		t.Fatalf("create rain job: %d", rJob.Code)
	}
	rp := doReq(http.MethodPost, "/api/v1/routes/rain-push", map[string]any{
		"from_date": d3,
		"to_date":   d4,
		"note":      "Heavy storms",
	})
	if rp.Code != http.StatusOK {
		t.Fatalf("rain push: %d %s", rp.Code, rp.Body.String())
	}
	var rpResp struct {
		BatchID    string `json:"batch_id"`
		MovedCount int    `json:"moved_count"`
	}
	_ = json.Unmarshal(rp.Body.Bytes(), &rpResp)
	if rpResp.MovedCount < 1 || rpResp.BatchID == "" {
		t.Fatalf("unexpected rain push response: %+v", rpResp)
	}
	undoRec := doReq(http.MethodPost, "/api/v1/routes/rain-push/"+rpResp.BatchID+"/revert", nil)
	if undoRec.Code != http.StatusOK {
		t.Fatalf("revert rain push: %d %s", undoRec.Code, undoRec.Body.String())
	}

	// 4. Per-Org JSON Backup Export & Idempotent Restore
	expRec := doReq(http.MethodGet, "/api/v1/backup/export", nil)
	if expRec.Code != http.StatusOK {
		t.Fatalf("backup export: %d %s", expRec.Code, expRec.Body.String())
	}
	var exportedBundle orgBackupBundle
	if err := json.Unmarshal(expRec.Body.Bytes(), &exportedBundle); err != nil {
		t.Fatalf("decode backup json: %v", err)
	}
	if exportedBundle.SchemaVersion != 1 || len(exportedBundle.Clients) < 1 || len(exportedBundle.Payments) < 1 {
		t.Fatalf("unexpected backup bundle: v=%d clients=%d payments=%d", exportedBundle.SchemaVersion, len(exportedBundle.Clients), len(exportedBundle.Payments))
	}
	impBackupRec := doReq(http.MethodPost, "/api/v1/backup/import", exportedBundle)
	if impBackupRec.Code != http.StatusOK {
		t.Fatalf("idempotent backup import: %d %s", impBackupRec.Code, impBackupRec.Body.String())
	}
}
