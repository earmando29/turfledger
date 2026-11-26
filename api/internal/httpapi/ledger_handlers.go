package httpapi

import (
	"context"
	"errors"
	"log/slog"
	"math"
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
)

func parsePaymentMethod(raw string) (sqlc.PaymentMethod, bool) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "cash":
		return sqlc.PaymentMethodCash, true
	case "check":
		return sqlc.PaymentMethodCheck, true
	case "zelle":
		return sqlc.PaymentMethodZelle, true
	case "venmo":
		return sqlc.PaymentMethodVenmo, true
	case "card":
		return sqlc.PaymentMethodCard, true
	case "", "other":
		return sqlc.PaymentMethodOther, true
	default:
		return "", false
	}
}

func pgNumericFromFloat(v float64) pgtype.Numeric {
	// Store with 2 decimal places (e.g. 1.50 -> Int=150, Exp=-2)
	scaled := int64(math.Round(v * 100))
	return pgtype.Numeric{Int: big.NewInt(scaled), Exp: -2, Valid: true}
}

// recalcJobTotalsTx recomputes subtotal, tax, and total from job_line_items inside an open tx.
func recalcJobTotalsTx(ctx context.Context, q *sqlc.Queries, orgID, jobID uuid.UUID, taxRateBps int32) (sqlc.Job, error) {
	items, err := q.ListJobLineItems(ctx, sqlc.ListJobLineItemsParams{
		OrganizationID: orgID,
		JobID:          jobID,
	})
	if err != nil {
		return sqlc.Job{}, err
	}
	var subtotal, taxableSubtotal int64
	for _, it := range items {
		subtotal += it.LineTotalCents
		if it.IsTaxable {
			taxableSubtotal += it.LineTotalCents
		}
	}
	taxCents, _ := calcTaxCents(taxableSubtotal, taxRateBps)
	totalCents := subtotal + taxCents
	return q.UpdateJobTotals(ctx, sqlc.UpdateJobTotalsParams{
		OrganizationID: orgID,
		ID:             jobID,
		SubtotalCents:  subtotal,
		TaxCents:       taxCents,
		TotalCents:     totalCents,
	})
}

// ============================================================
// JOB LINE ITEMS (1-TAP ADD-ONS)
// ============================================================

type addLineItemRequest struct {
	CatalogItemID  string  `json:"catalog_item_id"`
	Description    string  `json:"description"`
	Quantity       float64 `json:"quantity"`
	UnitPriceCents int64   `json:"unit_price_cents"`
	IsTaxable      *bool   `json:"is_taxable"`
}

func (s *Server) handleAddJobLineItem(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	jobID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_id", "invalid job id")
		return
	}
	var req addLineItemRequest
	if err := decodeJSON(w, r, &req, 16*1024); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	qty := req.Quantity
	if qty <= 0 {
		qty = 1
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	q := s.queries.WithTx(tx)

	job, err := q.GetJobByID(r.Context(), sqlc.GetJobByIDParams{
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

	var catalogID uuid.NullUUID
	desc := strings.TrimSpace(req.Description)
	unitPrice := req.UnitPriceCents
	isTaxable := true
	if req.IsTaxable != nil {
		isTaxable = *req.IsTaxable
	}

	if req.CatalogItemID != "" {
		cid, err := uuid.Parse(req.CatalogItemID)
		if err != nil {
			writeError(w, http.StatusBadRequest, "validation_error", "invalid catalog_item_id")
			return
		}
		cat, err := q.GetServiceCatalogItemByID(r.Context(), sqlc.GetServiceCatalogItemByIDParams{
			OrganizationID: p.OrganizationID,
			ID:             cid,
		})
		if err != nil {
			writeError(w, http.StatusNotFound, "not_found", "catalog item not found")
			return
		}
		catalogID = uuid.NullUUID{UUID: cat.ID, Valid: true}
		if desc == "" {
			desc = cat.Name
		}
		if unitPrice == 0 {
			unitPrice = cat.DefaultPriceCents
		}
		if req.IsTaxable == nil {
			isTaxable = cat.IsTaxable
		}
	}

	if desc == "" || unitPrice < 0 {
		writeError(w, http.StatusBadRequest, "validation_error", "description and non-negative unit_price_cents are required")
		return
	}
	lineTotal := int64(math.Round(float64(unitPrice) * qty))

	item, err := q.CreateJobLineItem(r.Context(), sqlc.CreateJobLineItemParams{
		OrganizationID: p.OrganizationID,
		JobID:          jobID,
		CatalogItemID:  catalogID,
		Description:    desc,
		Quantity:       pgNumericFromFloat(qty),
		UnitPriceCents: unitPrice,
		LineTotalCents: lineTotal,
		IsTaxable:      isTaxable,
		SortOrder:      10,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to add line item")
		return
	}

	updatedJob, err := recalcJobTotalsTx(r.Context(), q, p.OrganizationID, jobID, job.TaxRateBps)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to recalculate job totals")
		return
	}

	_ = audit.Record(r.Context(), q, audit.Entry{
		OrganizationID: p.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "job",
		EntityID:       jobID,
		Action:         "job.line_item_added",
		Before:         map[string]int64{"total_cents": job.TotalCents},
		After:          map[string]any{"description": desc, "line_total_cents": lineTotal, "new_total_cents": updatedJob.TotalCents},
		IPAddress:      ClientIP(r, s.cfg.TrustedProxies),
	})

	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit line item")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"line_item": item, "job": updatedJob})
}

func (s *Server) handleDeleteJobLineItem(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	jobID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_id", "invalid job id")
		return
	}
	itemID, err := uuid.Parse(chi.URLParam(r, "itemId"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_id", "invalid line item id")
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	q := s.queries.WithTx(tx)

	job, err := q.GetJobByID(r.Context(), sqlc.GetJobByIDParams{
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

	deleted, err := q.DeleteJobLineItem(r.Context(), sqlc.DeleteJobLineItemParams{
		OrganizationID: p.OrganizationID,
		JobID:          jobID,
		ID:             itemID,
	})
	if err != nil || deleted == 0 {
		writeError(w, http.StatusNotFound, "not_found", "line item not found")
		return
	}

	updatedJob, err := recalcJobTotalsTx(r.Context(), q, p.OrganizationID, jobID, job.TaxRateBps)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to recalculate totals")
		return
	}

	_ = audit.Record(r.Context(), q, audit.Entry{
		OrganizationID: p.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "job",
		EntityID:       jobID,
		Action:         "job.line_item_removed",
		Before:         map[string]int64{"total_cents": job.TotalCents},
		After:          map[string]any{"removed_item_id": itemID, "new_total_cents": updatedJob.TotalCents},
		IPAddress:      ClientIP(r, s.cfg.TrustedProxies),
	})

	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit deletion")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"job": updatedJob})
}

// ============================================================
// CLIENT LEDGER, RECORD PAYMENT & VOID PAYMENT
// ============================================================

type paymentAllocationDetailDTO struct {
	JobID         uuid.UUID `json:"job_id"`
	AmountCents   int64     `json:"amount_cents"`
	ScheduledDate string    `json:"scheduled_date"`
	IsRecurring   bool      `json:"is_recurring"`
	JobTitle      string    `json:"job_title"`
	PropertyLabel *string   `json:"property_label,omitempty"`
	AddressLine1  string    `json:"address_line1"`
	PhotoCount    int32     `json:"photo_count"`
}

type enrichedPaymentDTO struct {
	ID              uuid.UUID                    `json:"id"`
	OrganizationID  uuid.UUID                    `json:"organization_id"`
	ClientID        uuid.UUID                    `json:"client_id"`
	ClientName      string                       `json:"client_name,omitempty"`
	AmountCents     int64                        `json:"amount_cents"`
	Method          sqlc.PaymentMethod           `json:"method"`
	ReferenceNumber *string                      `json:"reference_number"`
	ReceivedAt      time.Time                    `json:"received_at"`
	Notes           *string                      `json:"notes"`
	Status          sqlc.PaymentStatus           `json:"status"`
	VoidedAt        *time.Time                   `json:"voided_at"`
	VoidReason      *string                      `json:"void_reason"`
	AllocatedCents  int64                        `json:"allocated_cents"`
	ProofPhotoCount int32                        `json:"proof_photo_count"`
	Allocations     []paymentAllocationDetailDTO `json:"allocations"`
}

func (s *Server) loadPaymentAllocationMap(ctx context.Context, orgID uuid.UUID, paymentIDs []uuid.UUID) (map[uuid.UUID][]paymentAllocationDetailDTO, error) {
	out := make(map[uuid.UUID][]paymentAllocationDetailDTO, len(paymentIDs))
	if len(paymentIDs) == 0 {
		return out, nil
	}
	rows, err := s.queries.ListPaymentAllocationsWithJobs(ctx, sqlc.ListPaymentAllocationsWithJobsParams{
		OrganizationID: orgID,
		PaymentIds:     paymentIDs,
	})
	if err != nil {
		return nil, err
	}
	for _, r := range rows {
		dateStr := ""
		if r.ScheduledDate.Valid {
			dateStr = r.ScheduledDate.Time.Format("2006-01-02")
		}
		out[r.PaymentID] = append(out[r.PaymentID], paymentAllocationDetailDTO{
			JobID:         r.JobID,
			AmountCents:   r.AmountCents,
			ScheduledDate: dateStr,
			IsRecurring:   r.ScheduleID.Valid,
			JobTitle:      r.JobTitle,
			PropertyLabel: r.PropertyLabel,
			AddressLine1:  r.AddressLine1,
			PhotoCount:    r.PhotoCount,
		})
	}
	return out, nil
}

func (s *Server) handleLedgerDashboard(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	today := orgTodayDate(p.OrgTimezone)
	monthStart := time.Date(today.Year(), today.Month(), 1, 0, 0, 0, 0, time.UTC)

	metrics, err := s.queries.GetOrgDashboardMetrics(r.Context(), sqlc.GetOrgDashboardMetricsParams{
		OrganizationID:  p.OrganizationID,
		PeriodStartTs:   monthStart,
		PeriodStartDate: pgDate(monthStart),
	})
	if err != nil {
		s.logger.Error("ledger dashboard metrics failed", slog.Any("err", err))
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load dashboard metrics")
		return
	}

	balances, err := s.queries.ListClientBalances(r.Context(), p.OrganizationID)
	if err != nil {
		s.logger.Error("list client balances failed", slog.Any("err", err))
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load client balances")
		return
	}

	recentPayments, err := s.queries.ListRecentOrgPayments(r.Context(), p.OrganizationID)
	if err != nil {
		s.logger.Error("list recent payments failed", slog.Any("err", err))
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load recent payments")
		return
	}

	payIDs := make([]uuid.UUID, 0, len(recentPayments))
	for _, rp := range recentPayments {
		payIDs = append(payIDs, rp.ID)
	}
	allocMap, err := s.loadPaymentAllocationMap(r.Context(), p.OrganizationID, payIDs)
	if err != nil {
		s.logger.Warn("load recent payment allocations failed", slog.Any("err", err))
		allocMap = map[uuid.UUID][]paymentAllocationDetailDTO{}
	}

	enrichedRecent := make([]enrichedPaymentDTO, 0, len(recentPayments))
	for _, rp := range recentPayments {
		allocs := allocMap[rp.ID]
		if allocs == nil {
			allocs = []paymentAllocationDetailDTO{}
		}
		enrichedRecent = append(enrichedRecent, enrichedPaymentDTO{
			ID:              rp.ID,
			OrganizationID:  rp.OrganizationID,
			ClientID:        rp.ClientID,
			ClientName:      rp.ClientName,
			AmountCents:     rp.AmountCents,
			Method:          rp.Method,
			ReferenceNumber: rp.ReferenceNumber,
			ReceivedAt:      rp.ReceivedAt,
			Notes:           rp.Notes,
			Status:          rp.Status,
			VoidedAt:        rp.VoidedAt,
			VoidReason:      rp.VoidReason,
			AllocatedCents:  rp.AllocatedCents,
			ProofPhotoCount: rp.ProofPhotoCount,
			Allocations:     allocs,
		})
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"metrics":         metrics,
		"client_balances": balances,
		"recent_payments": enrichedRecent,
	})
}

func (s *Server) handleGetClientLedger(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	clientID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_id", "invalid client id")
		return
	}
	client, err := s.queries.GetClientByID(r.Context(), sqlc.GetClientByIDParams{
		OrganizationID: p.OrganizationID,
		ID:             clientID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "not_found", "client not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load client")
		return
	}

	unpaidJobs, err := s.queries.ListClientUnpaidJobsFIFO(r.Context(), sqlc.ListClientUnpaidJobsFIFOParams{
		OrganizationID: p.OrganizationID,
		ClientID:       clientID,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load unpaid jobs")
		return
	}
	jobs, err := s.queries.ListClientJobsWithBilling(r.Context(), sqlc.ListClientJobsWithBillingParams{
		OrganizationID: p.OrganizationID,
		ClientID:       clientID,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load client jobs")
		return
	}
	payments, err := s.queries.ListClientPayments(r.Context(), sqlc.ListClientPaymentsParams{
		OrganizationID: p.OrganizationID,
		ClientID:       clientID,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load client payments")
		return
	}

	payIDs := make([]uuid.UUID, 0, len(payments))
	var totalBilled, totalDue, totalPosted, totalAllocated int64
	for _, j := range jobs {
		totalBilled += j.BillableCents
		totalDue += j.BalanceDueCents
	}
	for _, pay := range payments {
		payIDs = append(payIDs, pay.ID)
		if pay.Status == sqlc.PaymentStatusPosted {
			totalPosted += pay.AmountCents
			totalAllocated += pay.AllocatedCents
		}
	}
	credit := totalPosted - totalAllocated
	if credit < 0 {
		credit = 0
	}

	allocMap, err := s.loadPaymentAllocationMap(r.Context(), p.OrganizationID, payIDs)
	if err != nil {
		s.logger.Warn("load client payment allocations failed", slog.Any("err", err))
		allocMap = map[uuid.UUID][]paymentAllocationDetailDTO{}
	}
	enrichedPayments := make([]enrichedPaymentDTO, 0, len(payments))
	for _, pay := range payments {
		allocs := allocMap[pay.ID]
		if allocs == nil {
			allocs = []paymentAllocationDetailDTO{}
		}
		enrichedPayments = append(enrichedPayments, enrichedPaymentDTO{
			ID:              pay.ID,
			OrganizationID:  pay.OrganizationID,
			ClientID:        pay.ClientID,
			ClientName:      client.FullName,
			AmountCents:     pay.AmountCents,
			Method:          pay.Method,
			ReferenceNumber: pay.ReferenceNumber,
			ReceivedAt:      pay.ReceivedAt,
			Notes:           pay.Notes,
			Status:          pay.Status,
			VoidedAt:        pay.VoidedAt,
			VoidReason:      pay.VoidReason,
			AllocatedCents:  pay.AllocatedCents,
			ProofPhotoCount: pay.ProofPhotoCount,
			Allocations:     allocs,
		})
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"client": client,
		"summary": map[string]int64{
			"total_billed_cents": totalBilled,
			"total_paid_cents":   totalPosted,
			"balance_due_cents":  totalDue,
			"credit_cents":       credit,
		},
		"unpaid_jobs": unpaidJobs,
		"jobs":        jobs,
		"payments":    enrichedPayments,
	})
}

type paymentAllocationInput struct {
	JobID       string `json:"job_id"`
	AmountCents int64  `json:"amount_cents"`
}

type recordPaymentRequest struct {
	ClientID        string                   `json:"client_id"`
	JobID           string                   `json:"job_id"` // Convenience for 1-tap Paid on route cards
	MarkCompleted   bool                     `json:"mark_completed"`
	CompleteJobIDs  []string                 `json:"complete_job_ids"` // Convenience for multi-task "Pay All" on a grouped house card
	AmountCents     int64                    `json:"amount_cents"`
	Method          string                   `json:"method"`
	ReferenceNumber string                   `json:"reference_number"`
	ReceivedAt      string                   `json:"received_at"`
	Notes           string                   `json:"notes"`
	AutoAllocate    bool                     `json:"auto_allocate_fifo"`
	Allocations     []paymentAllocationInput `json:"allocations"`
}

func (s *Server) handleRecordPayment(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	var req recordPaymentRequest
	if err := decodeJSON(w, r, &req, 32*1024); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	if req.AmountCents <= 0 {
		writeError(w, http.StatusBadRequest, "validation_error", "amount_cents must be > 0")
		return
	}
	method, ok := parsePaymentMethod(req.Method)
	if !ok {
		writeError(w, http.StatusBadRequest, "validation_error", "invalid payment method")
		return
	}

	receivedAt := time.Now().UTC()
	if strings.TrimSpace(req.ReceivedAt) != "" {
		if t, err := time.Parse(time.RFC3339, strings.TrimSpace(req.ReceivedAt)); err == nil {
			receivedAt = t.UTC()
		} else if d, err := parseDateParam(req.ReceivedAt); err == nil {
			receivedAt = d
		}
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	q := s.queries.WithTx(tx)

	var clientID uuid.UUID
	var quickJobID uuid.NullUUID

	// 1-tap Paid from Route card: resolve client from job & optionally complete the job atomically!
	if req.JobID != "" {
		jid, err := uuid.Parse(req.JobID)
		if err != nil {
			writeError(w, http.StatusBadRequest, "validation_error", "invalid job_id")
			return
		}
		job, err := q.GetJobByID(r.Context(), sqlc.GetJobByIDParams{
			OrganizationID: p.OrganizationID,
			ID:             jid,
		})
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				writeError(w, http.StatusNotFound, "not_found", "job not found")
				return
			}
			writeError(w, http.StatusInternalServerError, "internal_error", "failed to load job")
			return
		}
		clientID = job.ClientID
		quickJobID = uuid.NullUUID{UUID: job.ID, Valid: true}

		if req.MarkCompleted && job.Status != sqlc.JobStatusCompleted {
			now := time.Now().UTC()
			if _, err := q.UpdateJobStatus(r.Context(), sqlc.UpdateJobStatusParams{
				OrganizationID:    p.OrganizationID,
				ID:                job.ID,
				Status:            sqlc.JobStatusCompleted,
				IsWaived:          false,
				CompletionNotes:   job.CompletionNotes,
				CompletedAt:       &now,
				CompletedByUserID: uuid.NullUUID{UUID: p.UserID, Valid: true},
			}); err != nil {
				writeError(w, http.StatusInternalServerError, "internal_error", "failed to mark job completed")
				return
			}
			_ = audit.Record(r.Context(), q, audit.Entry{
				OrganizationID: p.OrganizationID,
				ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
				ActorRole:      string(p.Role),
				EntityType:     "job",
				EntityID:       job.ID,
				Action:         "job.status_completed",
				Before:         map[string]any{"status": job.Status},
				After:          map[string]any{"status": "completed", "via": "quick_paid"},
				IPAddress:      ClientIP(r, s.cfg.TrustedProxies),
			})
		}
	} else {
		cid, err := uuid.Parse(req.ClientID)
		if err != nil {
			writeError(w, http.StatusBadRequest, "validation_error", "valid client_id or job_id is required")
			return
		}
		if _, err := q.GetClientByID(r.Context(), sqlc.GetClientByIDParams{
			OrganizationID: p.OrganizationID,
			ID:             cid,
		}); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				writeError(w, http.StatusNotFound, "not_found", "client not found")
				return
			}
			writeError(w, http.StatusInternalServerError, "internal_error", "failed to verify client")
			return
		}
		clientID = cid
	}

	// If paying multiple jobs at one house ("Pay All"), optionally complete each specified job atomically.
	for _, rawJID := range req.CompleteJobIDs {
		jid, err := uuid.Parse(rawJID)
		if err != nil {
			continue
		}
		job, err := q.GetJobByID(r.Context(), sqlc.GetJobByIDParams{
			OrganizationID: p.OrganizationID,
			ID:             jid,
		})
		if err != nil || job.ClientID != clientID || job.Status == sqlc.JobStatusCompleted {
			continue
		}
		now := time.Now().UTC()
		if _, err := q.UpdateJobStatus(r.Context(), sqlc.UpdateJobStatusParams{
			OrganizationID:    p.OrganizationID,
			ID:                job.ID,
			Status:            sqlc.JobStatusCompleted,
			IsWaived:          false,
			CompletionNotes:   job.CompletionNotes,
			CompletedAt:       &now,
			CompletedByUserID: uuid.NullUUID{UUID: p.UserID, Valid: true},
		}); err != nil {
			writeError(w, http.StatusInternalServerError, "internal_error", "failed to mark house job completed")
			return
		}
		_ = audit.Record(r.Context(), q, audit.Entry{
			OrganizationID: p.OrganizationID,
			ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
			ActorRole:      string(p.Role),
			EntityType:     "job",
			EntityID:       job.ID,
			Action:         "job.status_completed",
			Before:         map[string]any{"status": job.Status},
			After:          map[string]any{"status": "completed", "via": "house_pay_all"},
			IPAddress:      ClientIP(r, s.cfg.TrustedProxies),
		})
	}

	payment, err := q.CreatePayment(r.Context(), sqlc.CreatePaymentParams{
		OrganizationID:   p.OrganizationID,
		ClientID:         clientID,
		AmountCents:      req.AmountCents,
		Method:           method,
		ReferenceNumber:  strPtr(req.ReferenceNumber),
		ReceivedAt:       receivedAt,
		Notes:            strPtr(req.Notes),
		RecordedByUserID: p.UserID,
	})
	if err != nil {
		s.logger.Error("create payment failed", slog.Any("err", err))
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to record payment")
		return
	}

	// Build allocations: explicit list -> quick job -> FIFO across unpaid jobs
	remaining := req.AmountCents
	allocated := make([]sqlc.PaymentAllocation, 0)

	if len(req.Allocations) > 0 {
		for _, a := range req.Allocations {
			if a.AmountCents <= 0 {
				continue
			}
			if a.AmountCents > remaining {
				writeError(w, http.StatusBadRequest, "validation_error", "allocations exceed payment amount")
				return
			}
			jid, err := uuid.Parse(a.JobID)
			if err != nil {
				writeError(w, http.StatusBadRequest, "validation_error", "invalid allocation job_id")
				return
			}
			job, err := q.GetJobByID(r.Context(), sqlc.GetJobByIDParams{
				OrganizationID: p.OrganizationID,
				ID:             jid,
			})
			if err != nil || job.ClientID != clientID {
				writeError(w, http.StatusBadRequest, "validation_error", "allocation job does not belong to client")
				return
			}
			al, err := q.CreatePaymentAllocation(r.Context(), sqlc.CreatePaymentAllocationParams{
				OrganizationID: p.OrganizationID,
				PaymentID:      payment.ID,
				JobID:          jid,
				AmountCents:    a.AmountCents,
			})
			if err != nil {
				writeError(w, http.StatusInternalServerError, "internal_error", "failed to allocate payment")
				return
			}
			allocated = append(allocated, al)
			remaining -= a.AmountCents
		}
	} else if quickJobID.Valid {
		// Allocate to the tapped job first (up to its balance due), then FIFO any leftover overpayment.
		billing, err := q.GetJobBillingByID(r.Context(), sqlc.GetJobBillingByIDParams{
			OrganizationID: p.OrganizationID,
			JobID:          quickJobID.UUID,
		})
		if err == nil && billing.BalanceDueCents > 0 {
			applyAmt := remaining
			if applyAmt > billing.BalanceDueCents {
				applyAmt = billing.BalanceDueCents
			}
			al, err := q.CreatePaymentAllocation(r.Context(), sqlc.CreatePaymentAllocationParams{
				OrganizationID: p.OrganizationID,
				PaymentID:      payment.ID,
				JobID:          quickJobID.UUID,
				AmountCents:    applyAmt,
			})
			if err != nil {
				writeError(w, http.StatusInternalServerError, "internal_error", "failed to allocate payment to job")
				return
			}
			allocated = append(allocated, al)
			remaining -= applyAmt
		}
	}

	if req.AutoAllocate && remaining > 0 {
		unpaid, err := q.ListClientUnpaidJobsFIFO(r.Context(), sqlc.ListClientUnpaidJobsFIFOParams{
			OrganizationID: p.OrganizationID,
			ClientID:       clientID,
		})
		if err != nil {
			writeError(w, http.StatusInternalServerError, "internal_error", "failed to load unpaid jobs for FIFO")
			return
		}
		for _, uj := range unpaid {
			if remaining <= 0 {
				break
			}
			if quickJobID.Valid && uj.ID == quickJobID.UUID {
				continue
			}
			applyAmt := remaining
			if applyAmt > uj.BalanceDueCents {
				applyAmt = uj.BalanceDueCents
			}
			if applyAmt <= 0 {
				continue
			}
			al, err := q.CreatePaymentAllocation(r.Context(), sqlc.CreatePaymentAllocationParams{
				OrganizationID: p.OrganizationID,
				PaymentID:      payment.ID,
				JobID:          uj.ID,
				AmountCents:    applyAmt,
			})
			if err != nil {
				writeError(w, http.StatusInternalServerError, "internal_error", "failed to FIFO allocate payment")
				return
			}
			allocated = append(allocated, al)
			remaining -= applyAmt
		}
	}

	if err := audit.Record(r.Context(), q, audit.Entry{
		OrganizationID: p.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "payment",
		EntityID:       payment.ID,
		Action:         "payment.recorded",
		After: map[string]any{
			"client_id":           clientID,
			"amount_cents":        payment.AmountCents,
			"method":              payment.Method,
			"reference_number":    payment.ReferenceNumber,
			"allocations_count":   len(allocated),
			"unallocated_credits": remaining,
		},
		IPAddress: ClientIP(r, s.cfg.TrustedProxies),
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to record audit log")
		return
	}

	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit payment")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"payment":            payment,
		"allocations":        allocated,
		"unallocated_credit": remaining,
	})
}

type voidPaymentRequest struct {
	Reason string `json:"reason"`
}

func (s *Server) handleVoidPayment(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	paymentID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_id", "invalid payment id")
		return
	}
	var req voidPaymentRequest
	if err := decodeJSON(w, r, &req, 4*1024); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	reason := strings.TrimSpace(req.Reason)
	if reason == "" {
		writeError(w, http.StatusBadRequest, "validation_error", "void reason is required for audit trail")
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	q := s.queries.WithTx(tx)

	before, err := q.GetPaymentByID(r.Context(), sqlc.GetPaymentByIDParams{
		OrganizationID: p.OrganizationID,
		ID:             paymentID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "not_found", "payment not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load payment")
		return
	}
	if before.Status == sqlc.PaymentStatusVoided {
		writeError(w, http.StatusConflict, "already_voided", "payment is already voided")
		return
	}

	voided, err := q.VoidPayment(r.Context(), sqlc.VoidPaymentParams{
		OrganizationID: p.OrganizationID,
		ID:             paymentID,
		VoidedByUserID: uuid.NullUUID{UUID: p.UserID, Valid: true},
		VoidReason:     &reason,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to void payment")
		return
	}

	if err := audit.Record(r.Context(), q, audit.Entry{
		OrganizationID: p.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "payment",
		EntityID:       paymentID,
		Action:         "payment.voided",
		Before:         map[string]any{"status": before.Status, "amount_cents": before.AmountCents},
		After:          map[string]any{"status": voided.Status, "void_reason": reason},
		Note:           reason,
		IPAddress:      ClientIP(r, s.cfg.TrustedProxies),
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to record audit log")
		return
	}

	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit void")
		return
	}
	writeJSON(w, http.StatusOK, voided)
}
