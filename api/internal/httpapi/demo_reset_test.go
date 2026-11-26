package httpapi

import (
	"context"
	"io"
	"log/slog"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/peanutdevs/turfledger/api/internal/config"
	"github.com/peanutdevs/turfledger/api/internal/db"
	"github.com/peanutdevs/turfledger/api/internal/db/sqlc"
	"github.com/peanutdevs/turfledger/api/internal/storage"
)

func TestParseDailyCronUTC(t *testing.T) {
	h, m, ok := parseDailyCronUTC("0 3 * * *")
	if !ok || h != 3 || m != 0 {
		t.Fatalf("expected 03:00 ok=true, got %02d:%02d ok=%v", h, m, ok)
	}
	h, m, ok = parseDailyCronUTC("45 22 * * *")
	if !ok || h != 22 || m != 45 {
		t.Fatalf("expected 22:45 ok=true, got %02d:%02d ok=%v", h, m, ok)
	}
	if _, _, ok := parseDailyCronUTC("invalid"); ok {
		t.Fatal("expected invalid cron to return ok=false")
	}

	base := time.Date(2026, 11, 26, 4, 0, 0, 0, time.UTC)
	next := nextDailyRunUTC(base, 3, 0)
	if next.Day() != 27 || next.Hour() != 3 || next.Minute() != 0 {
		t.Fatalf("expected next run Nov 27 03:00 UTC, got %v", next)
	}
}

func TestDemoResetPreservesRealTenants(t *testing.T) {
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
		DemoModeEnabled: true,
		DemoResetCron:   "0 3 * * *",
		SessionTTL:      time.Hour,
	}
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	srv := NewServer(cfg, pool, store, logger)
	q := sqlc.New(pool)

	// 1. Create a real non-demo organization + client that MUST survive demo reset untouched.
	realOrg, err := q.CreateOrganization(ctx, sqlc.CreateOrganizationParams{
		Name:          "Real Lawn Business",
		Slug:          "real-biz-" + uuid.NewString()[:8],
		Timezone:      "America/Chicago",
		DefaultTaxBps: 0,
		IsDemo:        false,
	})
	if err != nil {
		t.Fatalf("create real org: %v", err)
	}
	if _, err := q.CreateClient(ctx, sqlc.CreateClientParams{
		OrganizationID:   realOrg.ID,
		FullName:         "Real Customer Must Survive",
		PreferredContact: sqlc.ContactMethodSms,
	}); err != nil {
		t.Fatalf("create real client: %v", err)
	}

	// 2. Seed demo workspace, add a temporary extra client, then trigger ResetDemoWorkspace.
	user, demoOrg, err := srv.ensureDemoWorkspace(ctx)
	if err != nil {
		t.Fatalf("ensure demo: %v", err)
	}
	if err := srv.seedDemoCRMIfEmpty(ctx, demoOrg.ID, user.ID); err != nil {
		t.Fatalf("seed demo: %v", err)
	}
	if _, err := q.CreateClient(ctx, sqlc.CreateClientParams{
		OrganizationID:   demoOrg.ID,
		FullName:         "Temporary Demo Visitor Client",
		PreferredContact: sqlc.ContactMethodSms,
	}); err != nil {
		t.Fatalf("create temp demo client: %v", err)
	}

	if err := srv.ResetDemoWorkspace(ctx); err != nil {
		t.Fatalf("ResetDemoWorkspace failed: %v", err)
	}

	// 3. Demo org should be freshly re-seeded with exactly the 4 starter clients (temp client gone).
	demoCount, err := q.CountClientsByOrg(ctx, demoOrg.ID)
	if err != nil {
		t.Fatalf("count demo clients: %v", err)
	}
	if demoCount != 4 {
		t.Fatalf("expected 4 freshly seeded demo clients after reset, got %d", demoCount)
	}

	// 4. Real org MUST still have its client untouched.
	realCount, err := q.CountClientsByOrg(ctx, realOrg.ID)
	if err != nil {
		t.Fatalf("count real clients: %v", err)
	}
	if realCount != 1 {
		t.Fatalf("expected real org client to be preserved (1), got %d", realCount)
	}
}
