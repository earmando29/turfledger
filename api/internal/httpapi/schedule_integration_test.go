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

	// 8. Reschedule prop2's job with scope="this_and_future" + change cadence to biweekly (+2 days from today).
	//    Verify old weekly occurrences are cleaned up, new biweekly (+14d) appears, and completed prop1 job is untouched!
	newAnchor := today.AddDate(0, 0, 2)
	newAnchorStr := newAnchor.Format("2006-01-02")
	r = doReq(http.MethodPost, "/api/v1/jobs/"+todayJobs[1].ID.String()+"/reschedule", map[string]any{
		"new_date":        newAnchorStr,
		"scope":           "this_and_future",
		"recurrence_kind": "biweekly",
		"note":            "Client moved to every other week",
	})
	if r.Code != http.StatusOK {
		t.Fatalf("series reschedule failed: %d %s", r.Code, r.Body.String())
	}

	// Next week on the OLD weekday should only have prop1 (NOT prop2)
	oldNextWeek := listJobs(today.AddDate(0, 0, 7).Format("2006-01-02"))
	for _, j := range oldNextWeek {
		if j.PropertyID == prop2.ID {
			t.Fatalf("stale future job for prop2 was not cleaned up on old weekday %s", today.AddDate(0, 0, 7).Format("2006-01-02"))
		}
	}

	// +7 days from newAnchor should NOT have prop2 (because it is now biweekly!)
	skippedBiweekly := listJobs(newAnchor.AddDate(0, 0, 7).Format("2006-01-02"))
	for _, j := range skippedBiweekly {
		if j.PropertyID == prop2.ID {
			t.Fatalf("prop2 should not occur +7d after switching to biweekly")
		}
	}

	// +14 days from newAnchor MUST have prop2!
	nextBiweekly := listJobs(newAnchor.AddDate(0, 0, 14).Format("2006-01-02"))
	foundBiweekly := false
	for _, j := range nextBiweekly {
		if j.PropertyID == prop2.ID {
			foundBiweekly = true
		}
	}
	if !foundBiweekly {
		t.Fatalf("expected prop2 job on biweekly date %s", newAnchor.AddDate(0, 0, 14).Format("2006-01-02"))
	}

	// GET /api/v1/properties/{id} must return prop2 with synced default_service_day + biweekly schedule!
	r = doReq(http.MethodGet, "/api/v1/properties/"+prop2.ID.String(), nil)
	if r.Code != http.StatusOK {
		t.Fatalf("get property failed: %d %s", r.Code, r.Body.String())
	}
	var propDetail struct {
		Property  sqlc.Property          `json:"property"`
		Schedules []sqlc.ServiceSchedule `json:"schedules"`
	}
	_ = json.Unmarshal(r.Body.Bytes(), &propDetail)
	if len(propDetail.Schedules) != 1 || propDetail.Schedules[0].RecurrenceKind != sqlc.RecurrenceKindBiweekly {
		t.Fatalf("expected 1 biweekly schedule on prop2, got %+v", propDetail.Schedules)
	}
	if propDetail.Property.DefaultServiceDay == nil || *propDetail.Property.DefaultServiceDay != int16(newAnchor.Weekday()) {
		t.Fatalf("expected prop2 default_service_day=%d, got %v", newAnchor.Weekday(), propDetail.Property.DefaultServiceDay)
	}
}
