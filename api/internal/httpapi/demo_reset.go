package httpapi

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/peanutdevs/turfledger/api/internal/audit"
)

// parseDailyCronUTC parses the minute and hour fields of a 5-field cron expression
// (e.g. "0 3 * * *" -> 03:00 UTC). Falls back to 03:00 UTC if not a fixed daily schedule.
func parseDailyCronUTC(expr string) (hour, minute int, ok bool) {
	fields := strings.Fields(strings.TrimSpace(expr))
	if len(fields) != 5 {
		return 3, 0, false
	}
	m, err1 := strconv.Atoi(fields[0])
	h, err2 := strconv.Atoi(fields[1])
	if err1 != nil || err2 != nil || m < 0 || m > 59 || h < 0 || h > 23 {
		return 3, 0, false
	}
	return h, m, true
}

func nextDailyRunUTC(now time.Time, hour, minute int) time.Time {
	u := now.UTC()
	next := time.Date(u.Year(), u.Month(), u.Day(), hour, minute, 0, 0, time.UTC)
	if !next.After(u) {
		next = next.Add(24 * time.Hour)
	}
	return next
}

// StartDemoResetScheduler runs a lightweight background goroutine that resets the isolated
// Portfolio Demo organization nightly according to DEMO_RESET_CRON (default 03:00 UTC).
func (s *Server) StartDemoResetScheduler(ctx context.Context) {
	if !s.cfg.DemoModeEnabled {
		return
	}
	hour, minute, parsed := parseDailyCronUTC(s.cfg.DemoResetCron)
	if !parsed {
		s.logger.Warn("DEMO_RESET_CRON is not a fixed daily UTC expression; defaulting to 03:00 UTC",
			slog.String("cron", s.cfg.DemoResetCron))
	}

	go func() {
		for {
			next := nextDailyRunUTC(time.Now(), hour, minute)
			wait := time.Until(next)
			s.logger.Info("demo reset scheduler armed",
				slog.Time("next_reset_utc", next),
				slog.Duration("wait", wait.Round(time.Second)))

			timer := time.NewTimer(wait)
			select {
			case <-ctx.Done():
				timer.Stop()
				return
			case <-timer.C:
				resetCtx, cancel := context.WithTimeout(ctx, 45*time.Second)
				if err := s.ResetDemoWorkspace(resetCtx); err != nil {
					s.logger.Error("nightly demo reset failed", slog.Any("err", err))
				} else {
					s.logger.Info("nightly demo workspace reset completed cleanly")
				}
				cancel()
			}
		}
	}()
}

// ResetDemoWorkspace wipes ONLY the isolated is_demo=TRUE organization's operational data
// (never touching real owner organizations or deleting immutable audit_logs) and re-seeds
// fresh demo clients, properties, schedules, and Today's Route stops.
func (s *Server) ResetDemoWorkspace(ctx context.Context) error {
	org, err := s.queries.GetOrganizationBySlug(ctx, demoOrgSlug)
	if errors.Is(err, pgx.ErrNoRows) {
		user, createdOrg, eErr := s.ensureDemoWorkspace(ctx)
		if eErr != nil {
			return eErr
		}
		return s.seedDemoCRMIfEmpty(ctx, createdOrg.ID, user.ID)
	}
	if err != nil {
		return fmt.Errorf("load demo org: %w", err)
	}
	if !org.IsDemo {
		return errors.New("refusing to reset non-demo organization")
	}

	user, err := s.queries.GetUserByEmail(ctx, demoUserEmail)
	if err != nil {
		user, org, err = s.ensureDemoWorkspace(ctx)
		if err != nil {
			return fmt.Errorf("ensure demo user: %w", err)
		}
	}

	// Collect demo media storage keys so we clean up object storage files after DB commit.
	var mediaKeys []string
	rows, qErr := s.pool.Query(ctx,
		`SELECT storage_key, thumb_key FROM media_attachments WHERE organization_id = $1`, org.ID)
	if qErr == nil {
		for rows.Next() {
			var fk, tk string
			if scanErr := rows.Scan(&fk, &tk); scanErr == nil {
				mediaKeys = append(mediaKeys, fk, tk)
			}
		}
		rows.Close()
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin demo reset tx: %w", err)
	}
	defer tx.Rollback(ctx)

	// Delete operational demo records in FK-safe order.
	// audit_logs is intentionally NEVER mutated or deleted (enforced by PostgreSQL trigger).
	deleteStmts := []string{
		`DELETE FROM payment_allocations WHERE organization_id = $1`,
		`DELETE FROM media_attachments WHERE organization_id = $1`,
		`DELETE FROM payments WHERE organization_id = $1`,
		`DELETE FROM job_line_items WHERE organization_id = $1`,
		`DELETE FROM jobs WHERE organization_id = $1`,
		`DELETE FROM service_schedules WHERE organization_id = $1`,
		`DELETE FROM properties WHERE organization_id = $1`,
		`DELETE FROM clients WHERE organization_id = $1`,
		`DELETE FROM service_catalog WHERE organization_id = $1`,
		`DELETE FROM rain_push_batches WHERE organization_id = $1`,
		`DELETE FROM import_resolution_items WHERE organization_id = $1`,
		`DELETE FROM idempotency_keys WHERE organization_id = $1`,
		`DELETE FROM sessions WHERE organization_id = $1`,
	}
	for _, stmt := range deleteStmts {
		if _, err := tx.Exec(ctx, stmt, org.ID); err != nil {
			return fmt.Errorf("demo reset exec %q: %w", stmt, err)
		}
	}

	q := s.queries.WithTx(tx)
	_ = audit.Record(ctx, q, audit.Entry{
		OrganizationID: org.ID,
		ActorUserID:    uuid.NullUUID{UUID: user.ID, Valid: true},
		ActorRole:      "system_scheduler",
		EntityType:     "organization",
		EntityID:       org.ID,
		Action:         "demo.nightly_reset",
		After:          map[string]any{"media_files_cleaned": len(mediaKeys) / 2},
	})

	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit demo reset: %w", err)
	}

	for _, key := range mediaKeys {
		_ = s.store.Delete(ctx, key)
	}

	return s.seedDemoCRMIfEmpty(ctx, org.ID, user.ID)
}
