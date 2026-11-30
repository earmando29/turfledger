package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"math/big"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/peanutdevs/turfledger/api/internal/audit"
	"github.com/peanutdevs/turfledger/api/internal/db/sqlc"
	"github.com/peanutdevs/turfledger/api/internal/schedule"
)

const defaultHorizonDays = 35

func pgDate(t time.Time) pgtype.Date {
	return pgtype.Date{Time: schedule.DateOnly(t), Valid: true}
}

func parseDateParam(raw string) (time.Time, error) {
	t, err := time.Parse("2006-01-02", strings.TrimSpace(raw))
	if err != nil {
		return time.Time{}, err
	}
	return schedule.DateOnly(t), nil
}

func parseOptPGDate(raw string) (pgtype.Date, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return pgtype.Date{Valid: false}, nil
	}
	t, err := parseDateParam(s)
	if err != nil {
		return pgtype.Date{}, err
	}
	return pgDate(t), nil
}

func pgNumericOne() pgtype.Numeric {
	return pgtype.Numeric{Int: big.NewInt(1), Exp: 0, Valid: true}
}

func calcTaxCents(subtotalCents int64, taxRateBps int32) (taxCents, totalCents int64) {
	if subtotalCents <= 0 || taxRateBps <= 0 {
		return 0, subtotalCents
	}
	taxCents = (subtotalCents*int64(taxRateBps) + 5000) / 10000
	return taxCents, subtotalCents + taxCents
}

func parseRecurrenceKind(raw string) (sqlc.RecurrenceKind, bool) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "weekly":
		return sqlc.RecurrenceKindWeekly, true
	case "biweekly":
		return sqlc.RecurrenceKindBiweekly, true
	case "every_n_days":
		return sqlc.RecurrenceKindEveryNDays, true
	case "monthly":
		return sqlc.RecurrenceKindMonthly, true
	default:
		return "", false
	}
}

func parseJobStatus(raw string) (sqlc.JobStatus, bool) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "scheduled":
		return sqlc.JobStatusScheduled, true
	case "completed":
		return sqlc.JobStatusCompleted, true
	case "skipped":
		return sqlc.JobStatusSkipped, true
	case "cancelled":
		return sqlc.JobStatusCancelled, true
	case "rescheduled":
		return sqlc.JobStatusRescheduled, true
	default:
		return "", false
	}
}

// materializeSchedulesForOrg idempotently generates concrete jobs across [windowStart, windowEnd]
// for all active recurring schedules of active properties. Existing jobs (including rain-pushed
// instances) are untouched because UNIQUE (schedule_id, original_anchor_date) prevents duplicates.
func (s *Server) materializeSchedulesForOrg(
	ctx context.Context,
	orgID uuid.UUID,
	taxRateBps int32,
	windowStart, windowEnd time.Time,
) error {
	rules, err := s.queries.ListActiveSchedulesForHorizon(ctx, orgID)
	if err != nil {
		return err
	}
	if len(rules) == 0 {
		return nil
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	q := s.queries.WithTx(tx)

	for _, r := range rules {
		if !r.AnchorDate.Valid {
			continue
		}
		var pausedPtr, untilPtr *time.Time
		if r.PausedUntil.Valid {
			t := r.PausedUntil.Time
			pausedPtr = &t
		}
		if r.EffectiveUntil.Valid {
			t := r.EffectiveUntil.Time
			untilPtr = &t
		}
		interval := 0
		if r.IntervalDays != nil {
			interval = int(*r.IntervalDays)
		}

		dates := schedule.GenerateDates(schedule.Rule{
			Kind:           r.RecurrenceKind,
			IntervalDays:   interval,
			DayOfWeek:      r.DayOfWeek,
			AnchorDate:     r.AnchorDate.Time,
			PausedUntil:    pausedPtr,
			EffectiveUntil: untilPtr,
		}, windowStart, windowEnd)

		rateCents := r.DefaultRateCents
		if r.PriceOverrideCents != nil {
			rateCents = *r.PriceOverrideCents
		}
		taxCents, totalCents := calcTaxCents(rateCents, taxRateBps)

		for _, d := range dates {
			job, err := q.MaterializeJobFromSchedule(ctx, sqlc.MaterializeJobFromScheduleParams{
				OrganizationID:     orgID,
				ClientID:           r.ClientID,
				PropertyID:         r.PropertyID,
				ScheduleID:         uuid.NullUUID{UUID: r.ID, Valid: true},
				OriginalAnchorDate: pgDate(d),
				ScheduledDate:      pgDate(d),
				RouteOrder:         r.DefaultRouteOrder,
				SubtotalCents:      rateCents,
				TaxRateBps:         taxRateBps,
				TaxCents:           taxCents,
				TotalCents:         totalCents,
			})
			if err != nil {
				if errors.Is(err, pgx.ErrNoRows) {
					// Already materialized (ON CONFLICT DO NOTHING) — skip cleanly.
					continue
				}
				return err
			}

			// Snapshot the initial default service line item on the newly created job.
			if _, err := q.CreateJobLineItem(ctx, sqlc.CreateJobLineItemParams{
				OrganizationID: orgID,
				JobID:          job.ID,
				Description:    r.Title,
				Quantity:       pgNumericOne(),
				UnitPriceCents: rateCents,
				LineTotalCents: rateCents,
				IsTaxable:      true,
				SortOrder:      0,
			}); err != nil {
				return err
			}
		}
	}

	return tx.Commit(ctx)
}

func orgTodayDate(tzName string) time.Time {
	loc, err := time.LoadLocation(tzName)
	if err != nil {
		loc = time.UTC
	}
	return schedule.DateOnly(time.Now().In(loc))
}

// ============================================================
// ACTIVE PROPERTIES PICKER & SCHEDULES CRUD
// ============================================================

func (s *Server) handleListActiveProperties(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	items, err := s.queries.ListActivePropertiesByOrg(r.Context(), p.OrganizationID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load active properties")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleListSchedules(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	items, err := s.queries.ListSchedulesByOrg(r.Context(), p.OrganizationID)
	if err != nil {
		s.logger.Error("list schedules failed", slog.Any("err", err))
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to list schedules")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

type upsertScheduleRequest struct {
	PropertyID         string `json:"property_id"`
	Title              string `json:"title"`
	RecurrenceKind     string `json:"recurrence_kind"`
	IntervalDays       *int32 `json:"interval_days"`
	DayOfWeek          *int16 `json:"day_of_week"`
	AnchorDate         string `json:"anchor_date"`
	PriceOverrideCents *int64 `json:"price_override_cents"`
	IsActive           *bool  `json:"is_active"`
	PausedUntil        string `json:"paused_until"`
	EffectiveUntil     string `json:"effective_until"`
}

func (s *Server) handleCreateSchedule(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	var req upsertScheduleRequest
	if err := decodeJSON(w, r, &req, 16*1024); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	propID, err := uuid.Parse(req.PropertyID)
	if err != nil {
		writeError(w, http.StatusBadRequest, "validation_error", "valid property_id is required")
		return
	}
	kind, ok := parseRecurrenceKind(req.RecurrenceKind)
	if !ok {
		writeError(w, http.StatusBadRequest, "validation_error", "recurrence_kind must be weekly, biweekly, every_n_days, or monthly")
		return
	}
	if kind == sqlc.RecurrenceKindEveryNDays && (req.IntervalDays == nil || *req.IntervalDays <= 0) {
		writeError(w, http.StatusBadRequest, "validation_error", "interval_days must be > 0 for every_n_days")
		return
	}
	if req.DayOfWeek != nil && (*req.DayOfWeek < 0 || *req.DayOfWeek > 6) {
		writeError(w, http.StatusBadRequest, "validation_error", "day_of_week must be 0..6")
		return
	}
	if req.PriceOverrideCents != nil && *req.PriceOverrideCents < 0 {
		writeError(w, http.StatusBadRequest, "validation_error", "price_override_cents must be >= 0")
		return
	}

	anchor, err := parseDateParam(req.AnchorDate)
	if err != nil {
		anchor = orgTodayDate(p.OrgTimezone)
	}
	pausedUntil, err := parseOptPGDate(req.PausedUntil)
	if err != nil {
		writeError(w, http.StatusBadRequest, "validation_error", "invalid paused_until date (YYYY-MM-DD)")
		return
	}
	effectiveUntil, err := parseOptPGDate(req.EffectiveUntil)
	if err != nil {
		writeError(w, http.StatusBadRequest, "validation_error", "invalid effective_until date (YYYY-MM-DD)")
		return
	}

	title := strings.TrimSpace(req.Title)
	if title == "" {
		title = "Standard Lawn Service"
	}
	isActive := true
	if req.IsActive != nil {
		isActive = *req.IsActive
	}

	// Verify property belongs to caller's organization.
	if _, err := s.queries.GetPropertyByID(r.Context(), sqlc.GetPropertyByIDParams{
		OrganizationID: p.OrganizationID,
		ID:             propID,
	}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "not_found", "property not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to verify property")
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	q := s.queries.WithTx(tx)

	created, err := q.CreateSchedule(r.Context(), sqlc.CreateScheduleParams{
		OrganizationID:     p.OrganizationID,
		PropertyID:         propID,
		Title:              title,
		RecurrenceKind:     kind,
		IntervalDays:       req.IntervalDays,
		DayOfWeek:          req.DayOfWeek,
		AnchorDate:         pgDate(anchor),
		PriceOverrideCents: req.PriceOverrideCents,
		IsActive:           isActive,
		PausedUntil:        pausedUntil,
		EffectiveUntil:     effectiveUntil,
	})
	if err != nil {
		s.logger.Error("create schedule failed", slog.Any("err", err))
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to create schedule")
		return
	}

	_ = audit.Record(r.Context(), q, audit.Entry{
		OrganizationID: p.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "schedule",
		EntityID:       created.ID,
		Action:         "schedule.created",
		After:          created,
		IPAddress:      ClientIP(r, s.cfg.TrustedProxies),
	})

	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit schedule")
		return
	}

	today := orgTodayDate(p.OrgTimezone)
	if err := s.materializeSchedulesForOrg(r.Context(), p.OrganizationID, p.OrgDefaultTaxBps, today, today.AddDate(0, 0, defaultHorizonDays)); err != nil {
		s.logger.Warn("horizon materialization after schedule create failed", slog.Any("err", err))
	}

	writeJSON(w, http.StatusCreated, created)
}

func (s *Server) handleUpdateSchedule(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	schedID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_id", "invalid schedule id")
		return
	}

	var req upsertScheduleRequest
	if err := decodeJSON(w, r, &req, 16*1024); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	kind, ok := parseRecurrenceKind(req.RecurrenceKind)
	if !ok {
		writeError(w, http.StatusBadRequest, "validation_error", "recurrence_kind must be weekly, biweekly, every_n_days, or monthly")
		return
	}
	if kind == sqlc.RecurrenceKindEveryNDays && (req.IntervalDays == nil || *req.IntervalDays <= 0) {
		writeError(w, http.StatusBadRequest, "validation_error", "interval_days must be > 0 for every_n_days")
		return
	}
	if req.DayOfWeek != nil && (*req.DayOfWeek < 0 || *req.DayOfWeek > 6) {
		writeError(w, http.StatusBadRequest, "validation_error", "day_of_week must be 0..6")
		return
	}
	pausedUntil, err := parseOptPGDate(req.PausedUntil)
	if err != nil {
		writeError(w, http.StatusBadRequest, "validation_error", "invalid paused_until date")
		return
	}
	effectiveUntil, err := parseOptPGDate(req.EffectiveUntil)
	if err != nil {
		writeError(w, http.StatusBadRequest, "validation_error", "invalid effective_until date")
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	q := s.queries.WithTx(tx)

	before, err := q.GetScheduleByID(r.Context(), sqlc.GetScheduleByIDParams{
		OrganizationID: p.OrganizationID,
		ID:             schedID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "not_found", "schedule not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load schedule")
		return
	}

	anchor := before.AnchorDate
	if strings.TrimSpace(req.AnchorDate) != "" {
		t, err := parseDateParam(req.AnchorDate)
		if err != nil {
			writeError(w, http.StatusBadRequest, "validation_error", "invalid anchor_date")
			return
		}
		anchor = pgDate(t)
	}
	title := strings.TrimSpace(req.Title)
	if title == "" {
		title = before.Title
	}
	isActive := before.IsActive
	if req.IsActive != nil {
		isActive = *req.IsActive
	}

	updated, err := q.UpdateSchedule(r.Context(), sqlc.UpdateScheduleParams{
		OrganizationID:     p.OrganizationID,
		ID:                 schedID,
		Title:              title,
		RecurrenceKind:     kind,
		IntervalDays:       req.IntervalDays,
		DayOfWeek:          req.DayOfWeek,
		AnchorDate:         anchor,
		PriceOverrideCents: req.PriceOverrideCents,
		IsActive:           isActive,
		PausedUntil:        pausedUntil,
		EffectiveUntil:     effectiveUntil,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to update schedule")
		return
	}

	today := orgTodayDate(p.OrgTimezone)
	if scheduleTimingChanged(before, updated) {
		if err := q.DeleteFutureScheduledJobsForSchedule(r.Context(), sqlc.DeleteFutureScheduledJobsForScheduleParams{
			OrganizationID: p.OrganizationID,
			ScheduleID:     uuid.NullUUID{UUID: schedID, Valid: true},
			FromDate:       pgDate(today),
			ExcludeJobID:   uuid.NullUUID{},
		}); err != nil {
			writeError(w, http.StatusInternalServerError, "internal_error", "failed to clear stale future scheduled jobs")
			return
		}
	}

	if updated.DayOfWeek != nil {
		_ = q.UpdatePropertyDefaultServiceDay(r.Context(), sqlc.UpdatePropertyDefaultServiceDayParams{
			OrganizationID:    p.OrganizationID,
			ID:                updated.PropertyID,
			DefaultServiceDay: updated.DayOfWeek,
		})
	}

	_ = audit.Record(r.Context(), q, audit.Entry{
		OrganizationID: p.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "schedule",
		EntityID:       schedID,
		Action:         "schedule.updated",
		Before:         before,
		After:          updated,
		IPAddress:      ClientIP(r, s.cfg.TrustedProxies),
	})

	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit schedule update")
		return
	}

	if updated.IsActive {
		winEnd := today.AddDate(0, 0, defaultHorizonDays)
		if updated.AnchorDate.Valid && updated.AnchorDate.Time.AddDate(0, 0, defaultHorizonDays).After(winEnd) {
			winEnd = updated.AnchorDate.Time.AddDate(0, 0, defaultHorizonDays)
		}
		_ = s.materializeSchedulesForOrg(r.Context(), p.OrganizationID, p.OrgDefaultTaxBps, today, winEnd)
	}

	writeJSON(w, http.StatusOK, updated)
}

func scheduleTimingChanged(before, after sqlc.ServiceSchedule) bool {
	if before.RecurrenceKind != after.RecurrenceKind || before.IsActive != after.IsActive {
		return true
	}
	if before.AnchorDate.Valid != after.AnchorDate.Valid ||
		(before.AnchorDate.Valid && !before.AnchorDate.Time.Equal(after.AnchorDate.Time)) {
		return true
	}
	if (before.DayOfWeek == nil) != (after.DayOfWeek == nil) ||
		(before.DayOfWeek != nil && *before.DayOfWeek != *after.DayOfWeek) {
		return true
	}
	if (before.IntervalDays == nil) != (after.IntervalDays == nil) ||
		(before.IntervalDays != nil && *before.IntervalDays != *after.IntervalDays) {
		return true
	}
	if before.PausedUntil.Valid != after.PausedUntil.Valid ||
		(before.PausedUntil.Valid && !before.PausedUntil.Time.Equal(after.PausedUntil.Time)) {
		return true
	}
	if before.EffectiveUntil.Valid != after.EffectiveUntil.Valid ||
		(before.EffectiveUntil.Valid && !before.EffectiveUntil.Time.Equal(after.EffectiveUntil.Time)) {
		return true
	}
	return false
}

// ============================================================
// JOBS, ROUTES & RAIN-DAY BULK PUSH
// ============================================================

func (s *Server) handleListJobs(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	today := orgTodayDate(p.OrgTimezone)

	fromDate := today
	toDate := today
	if raw := r.URL.Query().Get("from"); raw != "" {
		parsed, err := parseDateParam(raw)
		if err != nil {
			writeError(w, http.StatusBadRequest, "validation_error", "invalid from date (YYYY-MM-DD)")
			return
		}
		fromDate = parsed
	}
	if raw := r.URL.Query().Get("to"); raw != "" {
		parsed, err := parseDateParam(raw)
		if err != nil {
			writeError(w, http.StatusBadRequest, "validation_error", "invalid to date (YYYY-MM-DD)")
			return
		}
		toDate = parsed
	} else {
		toDate = fromDate
	}

	// Lazily ensure active recurring schedules are materialized through the requested window (capped at +90d).
	horizonStart := today
	if fromDate.Before(horizonStart) {
		horizonStart = fromDate
	}
	horizonEnd := today.AddDate(0, 0, defaultHorizonDays)
	if toDate.After(horizonEnd) {
		maxEnd := today.AddDate(0, 0, 90)
		if toDate.After(maxEnd) {
			horizonEnd = maxEnd
		} else {
			horizonEnd = toDate
		}
	}
	if !horizonEnd.Before(today.AddDate(0, 0, -1)) {
		matStart := horizonStart
		if matStart.Before(today) {
			matStart = today
		}
		if err := s.materializeSchedulesForOrg(r.Context(), p.OrganizationID, p.OrgDefaultTaxBps, matStart, horizonEnd); err != nil {
			s.logger.Warn("lazy schedule materialization failed", slog.Any("err", err))
		}
	}

	items, err := s.queries.ListJobsByDateRange(r.Context(), sqlc.ListJobsByDateRangeParams{
		OrganizationID: p.OrganizationID,
		FromDate:       pgDate(fromDate),
		ToDate:         pgDate(toDate),
	})
	if err != nil {
		s.logger.Error("list jobs failed", slog.Any("err", err))
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load route jobs")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"from":  fromDate.Format("2006-01-02"),
		"to":    toDate.Format("2006-01-02"),
		"items": items,
	})
}

type createAdHocJobRequest struct {
	PropertyID    string `json:"property_id"`
	ScheduledDate string `json:"scheduled_date"`
	Description   string `json:"description"`
	PriceCents    *int64 `json:"price_cents"`
}

func (s *Server) handleCreateAdHocJob(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	var req createAdHocJobRequest
	if err := decodeJSON(w, r, &req, 16*1024); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	propID, err := uuid.Parse(req.PropertyID)
	if err != nil {
		writeError(w, http.StatusBadRequest, "validation_error", "valid property_id is required")
		return
	}
	schedDate, err := parseDateParam(req.ScheduledDate)
	if err != nil {
		writeError(w, http.StatusBadRequest, "validation_error", "scheduled_date (YYYY-MM-DD) is required")
		return
	}

	prop, err := s.queries.GetPropertyByID(r.Context(), sqlc.GetPropertyByIDParams{
		OrganizationID: p.OrganizationID,
		ID:             propID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "not_found", "property not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load property")
		return
	}

	priceCents := prop.DefaultRateCents
	if req.PriceCents != nil {
		if *req.PriceCents < 0 {
			writeError(w, http.StatusBadRequest, "validation_error", "price_cents must be >= 0")
			return
		}
		priceCents = *req.PriceCents
	}
	desc := strings.TrimSpace(req.Description)
	if desc == "" {
		desc = "One-Off Lawn Service"
	}
	taxCents, totalCents := calcTaxCents(priceCents, p.OrgDefaultTaxBps)

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	q := s.queries.WithTx(tx)

	maxOrder, _ := q.GetMaxRouteOrderForDate(r.Context(), sqlc.GetMaxRouteOrderForDateParams{
		OrganizationID: p.OrganizationID,
		ScheduledDate:  pgDate(schedDate),
	})

	job, err := q.CreateAdHocJob(r.Context(), sqlc.CreateAdHocJobParams{
		OrganizationID: p.OrganizationID,
		ClientID:       prop.ClientID,
		PropertyID:     prop.ID,
		ScheduledDate:  pgDate(schedDate),
		RouteOrder:     maxOrder + 10,
		SubtotalCents:  priceCents,
		TaxRateBps:     p.OrgDefaultTaxBps,
		TaxCents:       taxCents,
		TotalCents:     totalCents,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to create one-off job")
		return
	}

	if _, err := q.CreateJobLineItem(r.Context(), sqlc.CreateJobLineItemParams{
		OrganizationID: p.OrganizationID,
		JobID:          job.ID,
		Description:    desc,
		Quantity:       pgNumericOne(),
		UnitPriceCents: priceCents,
		LineTotalCents: priceCents,
		IsTaxable:      true,
		SortOrder:      0,
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to create job line item")
		return
	}

	_ = audit.Record(r.Context(), q, audit.Entry{
		OrganizationID: p.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "job",
		EntityID:       job.ID,
		Action:         "job.created_adhoc",
		After:          map[string]any{"scheduled_date": schedDate.Format("2006-01-02"), "description": desc, "total_cents": totalCents},
		IPAddress:      ClientIP(r, s.cfg.TrustedProxies),
	})

	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit one-off job")
		return
	}
	writeJSON(w, http.StatusCreated, job)
}

func (s *Server) handleGetJob(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	jobID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_id", "invalid job id")
		return
	}
	job, err := s.queries.GetJobDetailByID(r.Context(), sqlc.GetJobDetailByIDParams{
		OrganizationID: p.OrganizationID,
		ID:             jobID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "not_found", "job not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load job")
		return
	}
	lineItems, err := s.queries.ListJobLineItems(r.Context(), sqlc.ListJobLineItemsParams{
		OrganizationID: p.OrganizationID,
		JobID:          jobID,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load line items")
		return
	}
	auditLogs, err := s.queries.ListEntityAuditLogs(r.Context(), sqlc.ListEntityAuditLogsParams{
		OrganizationID: p.OrganizationID,
		EntityType:     "job",
		EntityID:       jobID,
		Limit:          25,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load audit logs")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"job":        job,
		"line_items": lineItems,
		"audit_logs": auditLogs,
	})
}

type updateJobStatusRequest struct {
	Status          string `json:"status"`
	IsWaived        *bool  `json:"is_waived"`
	CompletionNotes string `json:"completion_notes"`
	Note            string `json:"note"`
}

func (s *Server) handleUpdateJobStatus(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	jobID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_id", "invalid job id")
		return
	}
	var req updateJobStatusRequest
	if err := decodeJSON(w, r, &req, 16*1024); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	nextStatus, ok := parseJobStatus(req.Status)
	if !ok {
		writeError(w, http.StatusBadRequest, "validation_error", "invalid status")
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	q := s.queries.WithTx(tx)

	before, err := q.GetJobByID(r.Context(), sqlc.GetJobByIDParams{
		OrganizationID: p.OrganizationID,
		ID:             jobID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "not_found", "job not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load job")
		return
	}

	// Financial integrity guardrail: cannot revert a completed job that already has posted payments allocated.
	if before.Status == sqlc.JobStatusCompleted && nextStatus != sqlc.JobStatusCompleted {
		allocs, err := q.CountActiveAllocationsForJob(r.Context(), sqlc.CountActiveAllocationsForJobParams{
			OrganizationID: p.OrganizationID,
			JobID:          jobID,
		})
		if err != nil {
			writeError(w, http.StatusInternalServerError, "internal_error", "failed to check payment allocations")
			return
		}
		if allocs > 0 {
			writeError(w, http.StatusConflict, "job_has_payments", "cannot revert a completed job with allocated payments; void the payment first")
			return
		}
	}

	isWaived := before.IsWaived
	if req.IsWaived != nil {
		isWaived = *req.IsWaived
	} else if nextStatus == sqlc.JobStatusSkipped || nextStatus == sqlc.JobStatusCancelled {
		isWaived = true
	} else if nextStatus == sqlc.JobStatusScheduled {
		isWaived = false
	}

	var completedAt *time.Time
	var completedBy uuid.NullUUID
	if nextStatus == sqlc.JobStatusCompleted {
		now := time.Now().UTC()
		completedAt = &now
		completedBy = uuid.NullUUID{UUID: p.UserID, Valid: true}
	}

	notesPtr := before.CompletionNotes
	if strings.TrimSpace(req.CompletionNotes) != "" {
		notesPtr = strPtr(req.CompletionNotes)
	}

	updated, err := q.UpdateJobStatus(r.Context(), sqlc.UpdateJobStatusParams{
		OrganizationID:    p.OrganizationID,
		ID:                jobID,
		Status:            nextStatus,
		IsWaived:          isWaived,
		CompletionNotes:   notesPtr,
		CompletedAt:       completedAt,
		CompletedByUserID: completedBy,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to update job status")
		return
	}

	if err := audit.Record(r.Context(), q, audit.Entry{
		OrganizationID: p.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "job",
		EntityID:       jobID,
		Action:         "job.status_" + string(nextStatus),
		Before:         map[string]any{"status": before.Status, "is_waived": before.IsWaived},
		After:          map[string]any{"status": updated.Status, "is_waived": updated.IsWaived, "total_cents": updated.TotalCents},
		Note:           strings.TrimSpace(req.Note),
		IPAddress:      ClientIP(r, s.cfg.TrustedProxies),
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to record audit log")
		return
	}

	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit status change")
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

type rescheduleJobRequest struct {
	NewDate        string `json:"new_date"`
	Note           string `json:"note"`
	Scope          string `json:"scope"`           // "this_only" (default) | "this_and_future"
	RecurrenceKind string `json:"recurrence_kind"` // optional override when scope == "this_and_future"
	IntervalDays   *int32 `json:"interval_days"`   // optional override for every_n_days
}

func (s *Server) handleRescheduleJob(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	jobID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_id", "invalid job id")
		return
	}
	var req rescheduleJobRequest
	if err := decodeJSON(w, r, &req, 8*1024); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	newDate, err := parseDateParam(req.NewDate)
	if err != nil {
		writeError(w, http.StatusBadRequest, "validation_error", "new_date (YYYY-MM-DD) is required")
		return
	}
	scope := strings.ToLower(strings.TrimSpace(req.Scope))
	if scope == "" {
		scope = "this_only"
	}
	if scope != "this_only" && scope != "this_and_future" {
		writeError(w, http.StatusBadRequest, "validation_error", "scope must be this_only or this_and_future")
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	q := s.queries.WithTx(tx)

	before, err := q.GetJobByID(r.Context(), sqlc.GetJobByIDParams{
		OrganizationID: p.OrganizationID,
		ID:             jobID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "not_found", "job not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load job")
		return
	}
	if before.Status == sqlc.JobStatusCompleted {
		writeError(w, http.StatusConflict, "job_completed", "cannot reschedule an already completed job")
		return
	}

	maxOrder, _ := q.GetMaxRouteOrderForDate(r.Context(), sqlc.GetMaxRouteOrderForDateParams{
		OrganizationID: p.OrganizationID,
		ScheduledDate:  pgDate(newDate),
	})

	if scope == "this_and_future" {
		if !before.ScheduleID.Valid {
			writeError(w, http.StatusBadRequest, "validation_error", "only recurring jobs support this_and_future rescheduling")
			return
		}
		schedBefore, err := q.GetScheduleByID(r.Context(), sqlc.GetScheduleByIDParams{
			OrganizationID: p.OrganizationID,
			ID:             before.ScheduleID.UUID,
		})
		if err != nil {
			writeError(w, http.StatusNotFound, "not_found", "parent recurring schedule not found")
			return
		}

		nextKind := schedBefore.RecurrenceKind
		if strings.TrimSpace(req.RecurrenceKind) != "" {
			parsedKind, ok := parseRecurrenceKind(req.RecurrenceKind)
			if !ok {
				writeError(w, http.StatusBadRequest, "validation_error", "recurrence_kind must be weekly, biweekly, every_n_days, or monthly")
				return
			}
			nextKind = parsedKind
		}

		var nextInterval *int32
		if nextKind == sqlc.RecurrenceKindEveryNDays {
			if req.IntervalDays != nil {
				nextInterval = req.IntervalDays
			} else {
				nextInterval = schedBefore.IntervalDays
			}
			if nextInterval == nil || *nextInterval <= 0 {
				writeError(w, http.StatusBadRequest, "validation_error", "interval_days must be > 0 for every_n_days")
				return
			}
		}

		var nextDOW *int16
		if nextKind == sqlc.RecurrenceKindWeekly || nextKind == sqlc.RecurrenceKindBiweekly {
			dow := int16(newDate.Weekday())
			nextDOW = &dow
		}

		cutoff := before.ScheduledDate.Time
		if newDate.Before(cutoff) {
			cutoff = newDate
		}
		if err := q.DeleteFutureScheduledJobsForSchedule(r.Context(), sqlc.DeleteFutureScheduledJobsForScheduleParams{
			OrganizationID: p.OrganizationID,
			ScheduleID:     before.ScheduleID,
			FromDate:       pgDate(cutoff),
			ExcludeJobID:   uuid.NullUUID{UUID: jobID, Valid: true},
		}); err != nil {
			writeError(w, http.StatusInternalServerError, "internal_error", "failed to clear future recurring jobs")
			return
		}

		hasAnchorConflict, _ := q.ExistsJobWithScheduleAnchor(r.Context(), sqlc.ExistsJobWithScheduleAnchorParams{
			OrganizationID:     p.OrganizationID,
			ScheduleID:         before.ScheduleID,
			OriginalAnchorDate: pgDate(newDate),
			ID:                 jobID,
		})

		var updated sqlc.Job
		if !hasAnchorConflict {
			updated, err = q.RescheduleJobWithAnchor(r.Context(), sqlc.RescheduleJobWithAnchorParams{
				OrganizationID:     p.OrganizationID,
				ID:                 jobID,
				ScheduledDate:      pgDate(newDate),
				OriginalAnchorDate: pgDate(newDate),
				RouteOrder:         maxOrder + 10,
			})
		} else {
			updated, err = q.RescheduleJob(r.Context(), sqlc.RescheduleJobParams{
				OrganizationID: p.OrganizationID,
				ID:             jobID,
				ScheduledDate:  pgDate(newDate),
				RouteOrder:     maxOrder + 10,
			})
		}
		if err != nil {
			writeError(w, http.StatusInternalServerError, "internal_error", "failed to reschedule job")
			return
		}

		schedAfter, err := q.UpdateSchedule(r.Context(), sqlc.UpdateScheduleParams{
			OrganizationID:     p.OrganizationID,
			ID:                 schedBefore.ID,
			Title:              schedBefore.Title,
			RecurrenceKind:     nextKind,
			IntervalDays:       nextInterval,
			DayOfWeek:          nextDOW,
			AnchorDate:         pgDate(newDate),
			PriceOverrideCents: schedBefore.PriceOverrideCents,
			IsActive:           schedBefore.IsActive,
			PausedUntil:        schedBefore.PausedUntil,
			EffectiveUntil:     schedBefore.EffectiveUntil,
		})
		if err != nil {
			writeError(w, http.StatusInternalServerError, "internal_error", "failed to update recurring schedule")
			return
		}

		if nextDOW != nil {
			_ = q.UpdatePropertyDefaultServiceDay(r.Context(), sqlc.UpdatePropertyDefaultServiceDayParams{
				OrganizationID:    p.OrganizationID,
				ID:                schedAfter.PropertyID,
				DefaultServiceDay: nextDOW,
			})
		}

		_ = audit.Record(r.Context(), q, audit.Entry{
			OrganizationID: p.OrganizationID,
			ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
			ActorRole:      string(p.Role),
			EntityType:     "schedule",
			EntityID:       schedBefore.ID,
			Action:         "schedule.series_rescheduled",
			Before:         schedBefore,
			After:          schedAfter,
			Note:           strings.TrimSpace(req.Note),
			IPAddress:      ClientIP(r, s.cfg.TrustedProxies),
		})

		if err := tx.Commit(r.Context()); err != nil {
			writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit series reschedule")
			return
		}

		today := orgTodayDate(p.OrgTimezone)
		winStart := today
		if newDate.Before(winStart) {
			winStart = newDate
		}
		winEnd := today.AddDate(0, 0, defaultHorizonDays)
		if newDate.AddDate(0, 0, defaultHorizonDays).After(winEnd) {
			winEnd = newDate.AddDate(0, 0, defaultHorizonDays)
		}
		if schedAfter.IsActive {
			_ = s.materializeSchedulesForOrg(r.Context(), p.OrganizationID, p.OrgDefaultTaxBps, winStart, winEnd)
		}

		writeJSON(w, http.StatusOK, updated)
		return
	}

	updated, err := q.RescheduleJob(r.Context(), sqlc.RescheduleJobParams{
		OrganizationID: p.OrganizationID,
		ID:             jobID,
		ScheduledDate:  pgDate(newDate),
		RouteOrder:     maxOrder + 10,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to reschedule job")
		return
	}

	_ = audit.Record(r.Context(), q, audit.Entry{
		OrganizationID: p.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "job",
		EntityID:       jobID,
		Action:         "job.rescheduled",
		Before:         map[string]any{"scheduled_date": before.ScheduledDate.Time.Format("2006-01-02")},
		After:          map[string]any{"scheduled_date": newDate.Format("2006-01-02")},
		Note:           strings.TrimSpace(req.Note),
		IPAddress:      ClientIP(r, s.cfg.TrustedProxies),
	})

	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit reschedule")
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

type reorderRouteRequest struct {
	Date   string   `json:"date"`
	JobIDs []string `json:"job_ids"`
}

func (s *Server) handleReorderRoute(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	var req reorderRouteRequest
	if err := decodeJSON(w, r, &req, 32*1024); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	routeDate, err := parseDateParam(req.Date)
	if err != nil {
		writeError(w, http.StatusBadRequest, "validation_error", "date (YYYY-MM-DD) is required")
		return
	}
	if len(req.JobIDs) == 0 {
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	q := s.queries.WithTx(tx)

	for idx, rawID := range req.JobIDs {
		jobID, err := uuid.Parse(rawID)
		if err != nil {
			writeError(w, http.StatusBadRequest, "validation_error", "invalid job id in job_ids")
			return
		}
		if err := q.UpdateJobRouteOrder(r.Context(), sqlc.UpdateJobRouteOrderParams{
			OrganizationID: p.OrganizationID,
			ID:             jobID,
			RouteOrder:     int32((idx + 1) * 10),
			ScheduledDate:  pgDate(routeDate),
		}); err != nil {
			writeError(w, http.StatusInternalServerError, "internal_error", "failed to reorder route")
			return
		}
	}

	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit route order")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

type rainPushRequest struct {
	FromDate string `json:"from_date"`
	ToDate   string `json:"to_date"`
	Note     string `json:"note"`
}

type rainPushSnapshot struct {
	JobID          uuid.UUID `json:"job_id"`
	PrevRouteOrder int32     `json:"prev_route_order"`
	ClientName     string    `json:"client_name"`
	PropertyLabel  string    `json:"property_label,omitempty"`
	Address        string    `json:"address"`
}

// handleRainPush moves all remaining 'scheduled' jobs on from_date to to_date in one atomic
// transaction, persists a rain_push_batches record for 1-tap Undo, and preserves original_anchor_date
// so recurring weekday anchors never drift.
func (s *Server) handleRainPush(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	var req rainPushRequest
	if err := decodeJSON(w, r, &req, 8*1024); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	fromDate, err := parseDateParam(req.FromDate)
	if err != nil {
		writeError(w, http.StatusBadRequest, "validation_error", "from_date (YYYY-MM-DD) is required")
		return
	}
	toDate, err := parseDateParam(req.ToDate)
	if err != nil {
		writeError(w, http.StatusBadRequest, "validation_error", "to_date (YYYY-MM-DD) is required")
		return
	}
	if fromDate.Equal(toDate) {
		writeError(w, http.StatusBadRequest, "validation_error", "to_date must be different from from_date")
		return
	}
	today := orgTodayDate(p.OrgTimezone)
	if toDate.Before(today) {
		writeError(w, http.StatusBadRequest, "validation_error", "rain push destination cannot be in the past")
		return
	}
	note := strings.TrimSpace(req.Note)
	if note == "" {
		note = "Rain delay — pushed remaining route"
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	q := s.queries.WithTx(tx)

	remaining, err := q.ListScheduledJobsForDate(r.Context(), sqlc.ListScheduledJobsForDateParams{
		OrganizationID: p.OrganizationID,
		ScheduledDate:  pgDate(fromDate),
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to query remaining jobs")
		return
	}
	if len(remaining) == 0 {
		writeJSON(w, http.StatusOK, map[string]any{"moved_count": 0})
		return
	}

	nextOrder, _ := q.GetMaxRouteOrderForDate(r.Context(), sqlc.GetMaxRouteOrderForDateParams{
		OrganizationID: p.OrganizationID,
		ScheduledDate:  pgDate(toDate),
	})

	ip := ClientIP(r, s.cfg.TrustedProxies)
	snapshots := make([]rainPushSnapshot, 0, len(remaining))
	for _, job := range remaining {
		nextOrder += 10
		if _, err := q.RescheduleJob(r.Context(), sqlc.RescheduleJobParams{
			OrganizationID: p.OrganizationID,
			ID:             job.ID,
			ScheduledDate:  pgDate(toDate),
			RouteOrder:     nextOrder,
		}); err != nil {
			writeError(w, http.StatusInternalServerError, "internal_error", "failed to move job")
			return
		}
		lbl := ""
		if job.PropertyLabel != nil {
			lbl = *job.PropertyLabel
		}
		snapshots = append(snapshots, rainPushSnapshot{
			JobID:          job.ID,
			PrevRouteOrder: job.RouteOrder,
			ClientName:     job.ClientName,
			PropertyLabel:  lbl,
			Address:        job.AddressLine1 + ", " + job.City + ", " + job.State,
		})

		if err := audit.Record(r.Context(), q, audit.Entry{
			OrganizationID: p.OrganizationID,
			ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
			ActorRole:      string(p.Role),
			EntityType:     "job",
			EntityID:       job.ID,
			Action:         "route.rain_push",
			Before:         map[string]any{"scheduled_date": fromDate.Format("2006-01-02")},
			After:          map[string]any{"scheduled_date": toDate.Format("2006-01-02")},
			Note:           note,
			IPAddress:      ip,
		}); err != nil {
			writeError(w, http.StatusInternalServerError, "internal_error", "failed to record audit log")
			return
		}
	}

	snapBytes, _ := json.Marshal(snapshots)
	batch, err := q.CreateRainPushBatch(r.Context(), sqlc.CreateRainPushBatchParams{
		OrganizationID:  p.OrganizationID,
		FromDate:        pgDate(fromDate),
		ToDate:          pgDate(toDate),
		Note:            note,
		JobSnapshots:    snapBytes,
		CreatedByUserID: p.UserID,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to record rain push batch")
		return
	}

	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit rain push")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"batch_id":    batch.ID,
		"moved_count": len(snapshots),
		"from_date":   fromDate.Format("2006-01-02"),
		"to_date":     toDate.Format("2006-01-02"),
		"houses":      snapshots,
	})
}

func (s *Server) handleListActiveRainPushes(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	batches, err := s.queries.ListActiveRainPushBatches(r.Context(), p.OrganizationID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load recent rain pushes")
		return
	}
	type batchDTO struct {
		ID        uuid.UUID          `json:"id"`
		FromDate  string             `json:"from_date"`
		ToDate    string             `json:"to_date"`
		Note      string             `json:"note"`
		Houses    []rainPushSnapshot `json:"houses"`
		CreatedAt time.Time          `json:"created_at"`
	}
	out := make([]batchDTO, 0, len(batches))
	for _, b := range batches {
		var houses []rainPushSnapshot
		_ = json.Unmarshal(b.JobSnapshots, &houses)
		out = append(out, batchDTO{
			ID:        b.ID,
			FromDate:  b.FromDate.Time.Format("2006-01-02"),
			ToDate:    b.ToDate.Time.Format("2006-01-02"),
			Note:      b.Note,
			Houses:    houses,
			CreatedAt: b.CreatedAt,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": out})
}

func (s *Server) handleRevertRainPush(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	batchID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_id", "invalid rain push batch id")
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	q := s.queries.WithTx(tx)

	batch, err := q.GetRainPushBatchByID(r.Context(), sqlc.GetRainPushBatchByIDParams{
		OrganizationID: p.OrganizationID,
		ID:             batchID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "not_found", "rain push batch not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load rain push batch")
		return
	}
	if batch.RevertedAt != nil {
		writeError(w, http.StatusConflict, "already_reverted", "this rain push has already been reverted")
		return
	}

	var snapshots []rainPushSnapshot
	_ = json.Unmarshal(batch.JobSnapshots, &snapshots)

	ip := ClientIP(r, s.cfg.TrustedProxies)
	revertedCount := 0
	for _, snap := range snapshots {
		job, err := q.GetJobByID(r.Context(), sqlc.GetJobByIDParams{
			OrganizationID: p.OrganizationID,
			ID:             snap.JobID,
		})
		if err != nil {
			continue
		}
		// Only revert jobs still scheduled (do not revert cuts already completed on the new day).
		if job.Status != sqlc.JobStatusScheduled {
			continue
		}
		if _, err := q.RescheduleJob(r.Context(), sqlc.RescheduleJobParams{
			OrganizationID: p.OrganizationID,
			ID:             job.ID,
			ScheduledDate:  batch.FromDate,
			RouteOrder:     snap.PrevRouteOrder,
		}); err != nil {
			writeError(w, http.StatusInternalServerError, "internal_error", "failed to revert moved job")
			return
		}
		revertedCount++

		_ = audit.Record(r.Context(), q, audit.Entry{
			OrganizationID: p.OrganizationID,
			ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
			ActorRole:      string(p.Role),
			EntityType:     "job",
			EntityID:       job.ID,
			Action:         "route.rain_push_reverted",
			Before:         map[string]any{"scheduled_date": job.ScheduledDate.Time.Format("2006-01-02")},
			After:          map[string]any{"scheduled_date": batch.FromDate.Time.Format("2006-01-02")},
			Note:           "Reverted rain push batch",
			IPAddress:      ip,
		})
	}

	if _, err := q.MarkRainPushBatchReverted(r.Context(), sqlc.MarkRainPushBatchRevertedParams{
		OrganizationID:   p.OrganizationID,
		ID:               batchID,
		RevertedByUserID: uuid.NullUUID{UUID: p.UserID, Valid: true},
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to mark rain push reverted")
		return
	}

	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit rain push revert")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"reverted_count": revertedCount,
		"from_date":      batch.FromDate.Time.Format("2006-01-02"),
		"to_date":        batch.ToDate.Time.Format("2006-01-02"),
	})
}
