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

func TestScheduleMaterializationRainPushAndPriceSnapshot(t *testing.T) {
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

	slug := "sched-test-" + uuid.NewString()[:8]
	org, err := q.CreateOrganization(ctx, sqlc.CreateOrganizationParams{
		Name:     "Schedule Test Org",
		Slug:     slug,
		Timezone: "America/Chicago",
	})
	if err != nil {
		t.Fatalf("create org: %v", err)
	}
	hash, _ := crypto.HashPassword("TestPass123!")
	user, err := q.CreateUser(ctx, sqlc.CreateUserParams{
		Email:        slug + "@example.com",
		PasswordHash: hash,
		FullName:     "Route Owner",
	})
	if err != nil {
		t.Fatalf("create user: %v", err)
	}
	_, _ = q.CreateOrgMembership(ctx, sqlc.CreateOrgMembershipParams{
		OrganizationID: org.ID,
		UserID:         user.ID,
		Role:           sqlc.OrgRoleOwner,
	})
	token, err := srv.createSessionTx(ctx, q, user.ID, org.ID, "go-test", "127.0.0.1")
	if err != nil {
		t.Fatalf("create session: %v", err)
	}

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

	// 1. Create client + 2 properties ($60 and $75)
	rec := doReq(http.MethodPost, "/api/v1/clients", map[string]any{
		"full_name":         "Rain Test Client",
		"preferred_contact": "sms",
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("create client: %d %s", rec.Code, rec.Body.String())
	}
	var client sqlc.Client
	_ = json.Unmarshal(rec.Body.Bytes(), &client)

	createProp := func(addr string, rate int64) sqlc.Property {
		r := doReq(http.MethodPost, "/api/v1/clients/"+client.ID.String()+"/properties", map[string]any{
			"address_line1":      addr,
			"city":               "Bentonville",
			"state":              "AR",
			"postal_code":        "72712",
			"default_rate_cents": rate,
			"status":             "active",
		})
		if r.Code != http.StatusCreated {
			t.Fatalf("create prop: %d %s", r.Code, r.Body.String())
		}
		var prop sqlc.Property
		_ = json.Unmarshal(r.Body.Bytes(), &prop)
		return prop
	}

	prop1 := createProp("101 First St", 6000)
	prop2 := createProp("202 Second St", 7500)

	today := orgTodayDate("America/Chicago")
	todayStr := today.Format("2006-01-02")
	tomorrowStr := today.AddDate(0, 0, 1).Format("2006-01-02")
	dow := int16(today.Weekday())

	// 2. Create weekly schedules anchored on today for both properties
	for _, prop := range []sqlc.Property{prop1, prop2} {
		r := doReq(http.MethodPost, "/api/v1/schedules", map[string]any{
			"property_id":     prop.ID.String(),
			"title":           "Weekly Mow",
			"recurrence_kind": "weekly",
			"day_of_week":     dow,
			"anchor_date":     todayStr,
		})
		if r.Code != http.StatusCreated {
			t.Fatalf("create schedule: %d %s", r.Code, r.Body.String())
		}
	}

	// 3. Query today's route -> must have exactly 2 scheduled jobs
	listJobs := func(dateStr string) []sqlc.ListJobsByDateRangeRow {
		r := doReq(http.MethodGet, "/api/v1/jobs?from="+dateStr+"&to="+dateStr, nil)
		if r.Code != http.StatusOK {
			t.Fatalf("list jobs: %d %s", r.Code, r.Body.String())
		}
		var resp struct {
			Items []sqlc.ListJobsByDateRangeRow `json:"items"`
		}
		_ = json.Unmarshal(r.Body.Bytes(), &resp)
		return resp.Items
	}

	todayJobs := listJobs(todayStr)
	if len(todayJobs) != 2 {
		t.Fatalf("expected 2 jobs today, got %d", len(todayJobs))
	}

	// 4. Mark job #1 completed, then raise prop1's default rate to $90 -> historical job stays $60!
	r := doReq(http.MethodPost, "/api/v1/jobs/"+todayJobs[0].ID.String()+"/status", map[string]any{
		"status":           "completed",
		"completion_notes": "Clean stripes",
	})
	if r.Code != http.StatusOK {
		t.Fatalf("complete job: %d %s", r.Code, r.Body.String())
	}

	r = doReq(http.MethodPatch, "/api/v1/properties/"+prop1.ID.String(), map[string]any{
		"address_line1":      prop1.AddressLine1,
		"city":               prop1.City,
		"state":              prop1.State,
		"postal_code":        prop1.PostalCode,
		"default_rate_cents": 9000,
		"status":             "active",
	})
	if r.Code != http.StatusOK {
		t.Fatalf("raise rate: %d %s", r.Code, r.Body.String())
	}

	// 5. Rain Push remaining scheduled jobs from today -> tomorrow (job #2 moves, completed job #1 stays!)
	r = doReq(http.MethodPost, "/api/v1/routes/rain-push", map[string]any{
		"from_date": todayStr,
		"to_date":   tomorrowStr,
		"note":      "Afternoon thunderstorms",
	})
	if r.Code != http.StatusOK {
		t.Fatalf("rain push: %d %s", r.Code, r.Body.String())
	}
	var pushResp struct {
		MovedCount int `json:"moved_count"`
	}
	_ = json.Unmarshal(r.Body.Bytes(), &pushResp)
	if pushResp.MovedCount != 1 {
		t.Fatalf("expected 1 job moved by rain push, got %d", pushResp.MovedCount)
	}

	// 6. Query today again (triggers lazy materialization!):
	//    - MUST NOT re-create a duplicate job for prop2 today!
	//    - Completed job #1 MUST STILL have total_cents = 6000 (price snapshot preserved!)
	todayAfter := listJobs(todayStr)
	if len(todayAfter) != 1 {
		t.Fatalf("expected exactly 1 job remaining today (no duplicate re-materialization!), got %d", len(todayAfter))
	}
	if todayAfter[0].TotalCents != 6000 {
		t.Fatalf("historical price snapshot corrupted: got %d want 6000", todayAfter[0].TotalCents)
	}

	// 7. Tomorrow must now have the 1 rain-pushed job!
	tomorrowJobs := listJobs(tomorrowStr)
	if len(tomorrowJobs) != 1 || tomorrowJobs[0].ID != todayJobs[1].ID {
		t.Fatalf("expected rain-pushed job on tomorrow's route, got %d jobs", len(tomorrowJobs))
	}
}
