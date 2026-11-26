package httpapi

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/peanutdevs/turfledger/api/internal/audit"
	"github.com/peanutdevs/turfledger/api/internal/db/sqlc"
	"github.com/peanutdevs/turfledger/api/internal/media"
)

type mediaAttachmentDTO struct {
	ID                  uuid.UUID           `json:"id"`
	JobID               *uuid.UUID          `json:"job_id"`
	PaymentID           *uuid.UUID          `json:"payment_id"`
	PropertyID          *uuid.UUID          `json:"property_id"`
	Category            sqlc.MediaCategory  `json:"category"`
	IsPortfolioFeatured bool                `json:"is_portfolio_featured"`
	MimeType            string              `json:"mime_type"`
	SizeBytes           int64               `json:"size_bytes"`
	SHA256Hex           string              `json:"sha256_hex"`
	CapturedAt          *time.Time          `json:"captured_at"`
	GPSLat              *float64            `json:"gps_lat"`
	GPSLng              *float64            `json:"gps_lng"`
	Caption             *string             `json:"caption"`
	CreatedAt           time.Time           `json:"created_at"`
	ThumbURL            string              `json:"thumb_url"`
	FullURL             string              `json:"full_url"`
	PropertyLabel       *string             `json:"property_label,omitempty"`
	PropertyAddress     *string             `json:"property_address,omitempty"`
	PropertyCity        *string             `json:"property_city,omitempty"`
	PropertyState       *string             `json:"property_state,omitempty"`
	PropertyPostalCode  *string             `json:"property_postal_code,omitempty"`
	ClientName          *string             `json:"client_name,omitempty"`
	ClientPhone         *string             `json:"client_phone,omitempty"`
	JobDate             *string             `json:"job_date,omitempty"`
	JobTitle            *string             `json:"job_title,omitempty"`
	JobIsRecurring      *bool               `json:"job_is_recurring,omitempty"`
}

func toMediaDTO(m sqlc.MediaAttachment) mediaAttachmentDTO {
	var jobID, payID, propID *uuid.UUID
	if m.JobID.Valid {
		id := m.JobID.UUID
		jobID = &id
	}
	if m.PaymentID.Valid {
		id := m.PaymentID.UUID
		payID = &id
	}
	if m.PropertyID.Valid {
		id := m.PropertyID.UUID
		propID = &id
	}
	return mediaAttachmentDTO{
		ID:                  m.ID,
		JobID:               jobID,
		PaymentID:           payID,
		PropertyID:          propID,
		Category:            m.Category,
		IsPortfolioFeatured: m.IsPortfolioFeatured,
		MimeType:            m.MimeType,
		SizeBytes:           m.SizeBytes,
		SHA256Hex:           m.Sha256Hex,
		CapturedAt:          m.CapturedAt,
		GPSLat:              m.GpsLat,
		GPSLng:              m.GpsLng,
		Caption:             m.Caption,
		CreatedAt:           m.CreatedAt,
		ThumbURL:            fmt.Sprintf("/api/v1/media/%s/file?variant=thumb", m.ID),
		FullURL:             fmt.Sprintf("/api/v1/media/%s/file?variant=full", m.ID),
	}
}

func parseMediaCategory(raw string) (sqlc.MediaCategory, bool) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "before":
		return sqlc.MediaCategoryBefore, true
	case "after":
		return sqlc.MediaCategoryAfter, true
	case "issue_damage":
		return sqlc.MediaCategoryIssueDamage, true
	case "payment_proof":
		return sqlc.MediaCategoryPaymentProof, true
	default:
		return "", false
	}
}

func (s *Server) handleUploadMedia(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())

	r.Body = http.MaxBytesReader(w, r.Body, media.MaxUploadBytes+512*1024)
	if err := r.ParseMultipartForm(media.MaxUploadBytes); err != nil {
		writeError(w, http.StatusBadRequest, "upload_too_large", "photo upload must be under 12 MB")
		return
	}

	category, ok := parseMediaCategory(r.FormValue("category"))
	if !ok {
		writeError(w, http.StatusBadRequest, "validation_error", "category must be before, after, issue_damage, or payment_proof")
		return
	}

	isPortfolio := strings.EqualFold(strings.TrimSpace(r.FormValue("is_portfolio_featured")), "true")
	if isPortfolio && category != sqlc.MediaCategoryBefore && category != sqlc.MediaCategoryAfter {
		writeError(w, http.StatusBadRequest, "portfolio_guardrail", "only before/after yard photos can be featured in the portfolio gallery")
		return
	}

	var jobNullID, paymentNullID, propNullID uuid.NullUUID
	if rawJobID := strings.TrimSpace(r.FormValue("job_id")); rawJobID != "" {
		jid, err := uuid.Parse(rawJobID)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid_id", "invalid job_id")
			return
		}
		job, err := s.queries.GetJobByID(r.Context(), sqlc.GetJobByIDParams{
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
		jobNullID = uuid.NullUUID{UUID: job.ID, Valid: true}
		propNullID = uuid.NullUUID{UUID: job.PropertyID, Valid: true}
	}

	if rawPaymentID := strings.TrimSpace(r.FormValue("payment_id")); rawPaymentID != "" {
		pid, err := uuid.Parse(rawPaymentID)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid_id", "invalid payment_id")
			return
		}
		if _, err := s.queries.GetPaymentByID(r.Context(), sqlc.GetPaymentByIDParams{
			OrganizationID: p.OrganizationID,
			ID:             pid,
		}); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				writeError(w, http.StatusNotFound, "not_found", "payment not found")
				return
			}
			writeError(w, http.StatusInternalServerError, "internal_error", "failed to load payment")
			return
		}
		paymentNullID = uuid.NullUUID{UUID: pid, Valid: true}
	}

	if !jobNullID.Valid && !paymentNullID.Valid {
		writeError(w, http.StatusBadRequest, "validation_error", "either job_id or payment_id is required")
		return
	}

	file, _, err := r.FormFile("file")
	if err != nil {
		writeError(w, http.StatusBadRequest, "missing_file", "photo file is required")
		return
	}
	defer file.Close()

	rawBytes, err := io.ReadAll(io.LimitReader(file, media.MaxUploadBytes+1))
	if err != nil {
		writeError(w, http.StatusBadRequest, "read_error", "failed to read uploaded file")
		return
	}
	if len(rawBytes) > media.MaxUploadBytes {
		writeError(w, http.StatusBadRequest, "upload_too_large", "photo upload must be under 12 MB")
		return
	}

	processed, err := media.ProcessImage(rawBytes)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_image", err.Error())
		return
	}

	fileID := uuid.New()
	now := time.Now().UTC()
	prefix := fmt.Sprintf("org/%s/%04d/%02d/%s", p.OrganizationID, now.Year(), now.Month(), fileID)
	fullKey := prefix + "_full.jpg"
	thumbKey := prefix + "_thumb.jpg"

	if _, err := s.store.Put(r.Context(), fullKey, bytes.NewReader(processed.FullBytes)); err != nil {
		s.logger.Error("store full photo failed", slog.Any("err", err))
		writeError(w, http.StatusInternalServerError, "storage_error", "failed to store photo")
		return
	}
	if _, err := s.store.Put(r.Context(), thumbKey, bytes.NewReader(processed.ThumbBytes)); err != nil {
		_ = s.store.Delete(r.Context(), fullKey)
		s.logger.Error("store thumb photo failed", slog.Any("err", err))
		writeError(w, http.StatusInternalServerError, "storage_error", "failed to store photo thumbnail")
		return
	}

	capturedAt := processed.EXIF.CapturedAt
	if capturedAt == nil {
		tNow := now
		capturedAt = &tNow
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		_ = s.store.Delete(r.Context(), fullKey)
		_ = s.store.Delete(r.Context(), thumbKey)
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	q := s.queries.WithTx(tx)

	rec, err := q.CreateMediaAttachment(r.Context(), sqlc.CreateMediaAttachmentParams{
		OrganizationID:      p.OrganizationID,
		JobID:               jobNullID,
		PaymentID:           paymentNullID,
		PropertyID:          propNullID,
		Category:            category,
		IsPortfolioFeatured: isPortfolio,
		StorageKey:          fullKey,
		ThumbKey:            thumbKey,
		MimeType:            processed.MimeType,
		SizeBytes:           processed.SizeBytes,
		Sha256Hex:           processed.SHA256Hex,
		CapturedAt:          capturedAt,
		GpsLat:              processed.EXIF.GPSLat,
		GpsLng:              processed.EXIF.GPSLng,
		Caption:             strPtr(r.FormValue("caption")),
		UploadedByUserID:    p.UserID,
	})
	if err != nil {
		_ = s.store.Delete(r.Context(), fullKey)
		_ = s.store.Delete(r.Context(), thumbKey)
		s.logger.Error("create media record failed", slog.Any("err", err))
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to save photo metadata")
		return
	}

	if err := audit.Record(r.Context(), q, audit.Entry{
		OrganizationID: p.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "media",
		EntityID:       rec.ID,
		Action:         "media.uploaded",
		After: map[string]any{
			"category":              rec.Category,
			"is_portfolio_featured": rec.IsPortfolioFeatured,
			"sha256_hex":            rec.Sha256Hex,
			"size_bytes":            rec.SizeBytes,
		},
		IPAddress: ClientIP(r, s.cfg.TrustedProxies),
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to record audit log")
		return
	}

	if err := tx.Commit(r.Context()); err != nil {
		_ = s.store.Delete(r.Context(), fullKey)
		_ = s.store.Delete(r.Context(), thumbKey)
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit photo upload")
		return
	}

	writeJSON(w, http.StatusCreated, toMediaDTO(rec))
}

func (s *Server) handleStreamMediaFile(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	mediaID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_id", "invalid media id")
		return
	}

	rec, err := s.queries.GetMediaAttachmentByID(r.Context(), sqlc.GetMediaAttachmentByIDParams{
		OrganizationID: p.OrganizationID,
		ID:             mediaID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "not_found", "photo not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load photo")
		return
	}

	variant := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("variant")))
	key := rec.StorageKey
	etag := fmt.Sprintf(`"%s-full"`, rec.Sha256Hex)
	if variant == "thumb" {
		key = rec.ThumbKey
		etag = fmt.Sprintf(`"%s-thumb"`, rec.Sha256Hex)
	}

	if r.Header.Get("If-None-Match") == etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}

	rc, err := s.store.Open(r.Context(), key)
	if err != nil {
		s.logger.Warn("open media object failed", slog.String("key", key), slog.Any("err", err))
		writeError(w, http.StatusNotFound, "object_missing", "photo file is unavailable")
		return
	}
	defer rc.Close()

	w.Header().Set("Content-Type", rec.MimeType)
	w.Header().Set("Cache-Control", "private, max-age=86400")
	w.Header().Set("ETag", etag)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, rc)
}

func (s *Server) handleListJobMedia(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	jobID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_id", "invalid job id")
		return
	}
	rows, err := s.queries.ListMediaByJob(r.Context(), sqlc.ListMediaByJobParams{
		OrganizationID: p.OrganizationID,
		JobID:          uuid.NullUUID{UUID: jobID, Valid: true},
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to list job photos")
		return
	}
	items := make([]mediaAttachmentDTO, 0, len(rows))
	for _, row := range rows {
		items = append(items, toMediaDTO(row))
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleListPaymentMedia(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	payID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_id", "invalid payment id")
		return
	}
	rows, err := s.queries.ListMediaByPayment(r.Context(), sqlc.ListMediaByPaymentParams{
		OrganizationID: p.OrganizationID,
		PaymentID:      uuid.NullUUID{UUID: payID, Valid: true},
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to list payment proof photos")
		return
	}
	items := make([]mediaAttachmentDTO, 0, len(rows))
	for _, row := range rows {
		items = append(items, toMediaDTO(row))
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleListPortfolio(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	includeAll := strings.EqualFold(strings.TrimSpace(r.URL.Query().Get("scope")), "all")
	rows, err := s.queries.ListPortfolioMedia(r.Context(), sqlc.ListPortfolioMediaParams{
		OrganizationID:    p.OrganizationID,
		IncludeUnfeatured: includeAll,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to list portfolio gallery")
		return
	}
	items := make([]mediaAttachmentDTO, 0, len(rows))
	for _, row := range rows {
		dto := toMediaDTO(sqlc.MediaAttachment{
			ID:                  row.ID,
			OrganizationID:      row.OrganizationID,
			JobID:               row.JobID,
			PaymentID:           row.PaymentID,
			PropertyID:          row.PropertyID,
			Category:            row.Category,
			IsPortfolioFeatured: row.IsPortfolioFeatured,
			StorageKey:          row.StorageKey,
			ThumbKey:            row.ThumbKey,
			MimeType:            row.MimeType,
			SizeBytes:           row.SizeBytes,
			Sha256Hex:           row.Sha256Hex,
			CapturedAt:          row.CapturedAt,
			GpsLat:              row.GpsLat,
			GpsLng:              row.GpsLng,
			Caption:             row.Caption,
			UploadedByUserID:    row.UploadedByUserID,
			DeletedAt:           row.DeletedAt,
			CreatedAt:           row.CreatedAt,
		})
		dto.PropertyLabel = row.PropertyLabel
		dto.PropertyAddress = row.PropertyAddress
		dto.PropertyCity = row.PropertyCity
		dto.PropertyState = row.PropertyState
		dto.PropertyPostalCode = row.PropertyPostalCode
		dto.ClientName = row.ClientName
		dto.ClientPhone = row.ClientPhone
		if row.JobDate.Valid {
			d := row.JobDate.Time.Format("2006-01-02")
			dto.JobDate = &d
		}
		if t := strings.TrimSpace(row.JobTitle); t != "" {
			dto.JobTitle = &t
		}
		isRec := row.JobScheduleID.Valid
		dto.JobIsRecurring = &isRec
		items = append(items, dto)
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

type updateMediaRequest struct {
	Category            *string `json:"category"`
	IsPortfolioFeatured *bool   `json:"is_portfolio_featured"`
	Caption             *string `json:"caption"`
}

func (s *Server) handleUpdateMedia(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	mediaID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_id", "invalid media id")
		return
	}
	var req updateMediaRequest
	if err := decodeJSON(w, r, &req, 16*1024); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	q := s.queries.WithTx(tx)

	before, err := q.GetMediaAttachmentByID(r.Context(), sqlc.GetMediaAttachmentByIDParams{
		OrganizationID: p.OrganizationID,
		ID:             mediaID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "not_found", "photo not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load photo")
		return
	}

	nextCategory := before.Category
	if req.Category != nil {
		cat, ok := parseMediaCategory(*req.Category)
		if !ok {
			writeError(w, http.StatusBadRequest, "validation_error", "category must be before, after, issue_damage, or payment_proof")
			return
		}
		nextCategory = cat
	}

	nextFeatured := before.IsPortfolioFeatured
	if req.IsPortfolioFeatured != nil {
		nextFeatured = *req.IsPortfolioFeatured
	} else if nextCategory != sqlc.MediaCategoryBefore && nextCategory != sqlc.MediaCategoryAfter {
		// Automatically unfeature if reclassified to payment_proof or issue_damage
		nextFeatured = false
	}
	if nextFeatured && nextCategory != sqlc.MediaCategoryBefore && nextCategory != sqlc.MediaCategoryAfter {
		writeError(w, http.StatusBadRequest, "portfolio_guardrail", "payment proof and issue/damage photos can never be featured in the portfolio gallery")
		return
	}

	nextCaption := before.Caption
	if req.Caption != nil {
		nextCaption = strPtr(*req.Caption)
	}

	updated, err := q.UpdateMediaAttachment(r.Context(), sqlc.UpdateMediaAttachmentParams{
		OrganizationID:      p.OrganizationID,
		ID:                  mediaID,
		Category:            nextCategory,
		IsPortfolioFeatured: nextFeatured,
		Caption:             nextCaption,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to update photo")
		return
	}

	if err := audit.Record(r.Context(), q, audit.Entry{
		OrganizationID: p.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "media",
		EntityID:       mediaID,
		Action:         "media.updated",
		Before: map[string]any{
			"category":              before.Category,
			"is_portfolio_featured": before.IsPortfolioFeatured,
			"caption":               before.Caption,
		},
		After: map[string]any{
			"category":              updated.Category,
			"is_portfolio_featured": updated.IsPortfolioFeatured,
			"caption":               updated.Caption,
		},
		IPAddress: ClientIP(r, s.cfg.TrustedProxies),
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to record audit log")
		return
	}

	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit photo update")
		return
	}
	writeJSON(w, http.StatusOK, toMediaDTO(updated))
}

func (s *Server) handleDeleteMedia(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	mediaID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_id", "invalid media id")
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	q := s.queries.WithTx(tx)

	deleted, err := q.SoftDeleteMediaAttachment(r.Context(), sqlc.SoftDeleteMediaAttachmentParams{
		OrganizationID: p.OrganizationID,
		ID:             mediaID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "not_found", "photo not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to remove photo")
		return
	}

	if err := audit.Record(r.Context(), q, audit.Entry{
		OrganizationID: p.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "media",
		EntityID:       mediaID,
		Action:         "media.soft_deleted",
		After:          map[string]any{"category": deleted.Category},
		IPAddress:      ClientIP(r, s.cfg.TrustedProxies),
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to record audit log")
		return
	}

	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit photo removal")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
