package httpapi

import (
	"errors"
	"log/slog"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/peanutdevs/turfledger/api/internal/audit"
	"github.com/peanutdevs/turfledger/api/internal/db/sqlc"
)

func strPtr(s string) *string {
	t := strings.TrimSpace(s)
	if t == "" {
		return nil
	}
	return &t
}

func parseContactMethod(raw string) (sqlc.ContactMethod, bool) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", "sms":
		return sqlc.ContactMethodSms, true
	case "call":
		return sqlc.ContactMethodCall, true
	case "email":
		return sqlc.ContactMethodEmail, true
	default:
		return "", false
	}
}

func parsePropertyStatus(raw string) (sqlc.PropertyStatus, bool) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", "active":
		return sqlc.PropertyStatusActive, true
	case "paused":
		return sqlc.PropertyStatusPaused, true
	case "archived":
		return sqlc.PropertyStatusArchived, true
	default:
		return "", false
	}
}

// ============================================================
// CLIENTS
// ============================================================

func (s *Server) handleListClients(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	search := strings.TrimSpace(r.URL.Query().Get("q"))
	includeArchived := strings.EqualFold(r.URL.Query().Get("include_archived"), "true")

	items, err := s.queries.ListClients(r.Context(), sqlc.ListClientsParams{
		OrganizationID:  p.OrganizationID,
		IncludeArchived: includeArchived,
		Search:          search,
	})
	if err != nil {
		s.logger.Error("list clients failed", slog.Any("err", err))
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to list clients")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

type upsertClientRequest struct {
	FullName         string `json:"full_name"`
	CompanyName      string `json:"company_name"`
	Phone            string `json:"phone"`
	Email            string `json:"email"`
	PreferredContact string `json:"preferred_contact"`
	BillingNotes     string `json:"billing_notes"`
}

func (s *Server) handleCreateClient(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	var req upsertClientRequest
	if err := decodeJSON(w, r, &req, 32*1024); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	req.FullName = strings.TrimSpace(req.FullName)
	if req.FullName == "" {
		writeError(w, http.StatusBadRequest, "validation_error", "full_name is required")
		return
	}
	contact, ok := parseContactMethod(req.PreferredContact)
	if !ok {
		writeError(w, http.StatusBadRequest, "validation_error", "preferred_contact must be sms, call, or email")
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	q := s.queries.WithTx(tx)

	client, err := q.CreateClient(r.Context(), sqlc.CreateClientParams{
		OrganizationID:   p.OrganizationID,
		FullName:         req.FullName,
		CompanyName:      strPtr(req.CompanyName),
		Phone:            strPtr(req.Phone),
		Email:            strPtr(req.Email),
		PreferredContact: contact,
		BillingNotes:     strPtr(req.BillingNotes),
	})
	if err != nil {
		s.logger.Error("create client failed", slog.Any("err", err))
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to create client")
		return
	}

	if err := audit.Record(r.Context(), q, audit.Entry{
		OrganizationID: p.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "client",
		EntityID:       client.ID,
		Action:         "client.created",
		After:          client,
		IPAddress:      ClientIP(r, s.cfg.TrustedProxies),
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to record audit log")
		return
	}

	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit client")
		return
	}
	writeJSON(w, http.StatusCreated, client)
}

func (s *Server) handleGetClient(w http.ResponseWriter, r *http.Request) {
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
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to fetch client")
		return
	}

	properties, err := s.queries.ListPropertiesByClient(r.Context(), sqlc.ListPropertiesByClientParams{
		OrganizationID: p.OrganizationID,
		ClientID:       clientID,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to fetch client properties")
		return
	}

	auditLogs, err := s.queries.ListEntityAuditLogs(r.Context(), sqlc.ListEntityAuditLogsParams{
		OrganizationID: p.OrganizationID,
		EntityType:     "client",
		EntityID:       clientID,
		Limit:          25,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to fetch client audit logs")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"client":     client,
		"properties": properties,
		"audit_logs": auditLogs,
	})
}

func (s *Server) handleUpdateClient(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	clientID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_id", "invalid client id")
		return
	}

	var req upsertClientRequest
	if err := decodeJSON(w, r, &req, 32*1024); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	req.FullName = strings.TrimSpace(req.FullName)
	if req.FullName == "" {
		writeError(w, http.StatusBadRequest, "validation_error", "full_name is required")
		return
	}
	contact, ok := parseContactMethod(req.PreferredContact)
	if !ok {
		writeError(w, http.StatusBadRequest, "validation_error", "preferred_contact must be sms, call, or email")
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	q := s.queries.WithTx(tx)

	before, err := q.GetClientByID(r.Context(), sqlc.GetClientByIDParams{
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

	updated, err := q.UpdateClient(r.Context(), sqlc.UpdateClientParams{
		OrganizationID:   p.OrganizationID,
		ID:               clientID,
		FullName:         req.FullName,
		CompanyName:      strPtr(req.CompanyName),
		Phone:            strPtr(req.Phone),
		Email:            strPtr(req.Email),
		PreferredContact: contact,
		BillingNotes:     strPtr(req.BillingNotes),
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to update client")
		return
	}

	if err := audit.Record(r.Context(), q, audit.Entry{
		OrganizationID: p.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "client",
		EntityID:       clientID,
		Action:         "client.updated",
		Before:         before,
		After:          updated,
		IPAddress:      ClientIP(r, s.cfg.TrustedProxies),
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to record audit log")
		return
	}

	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit update")
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

type archiveClientRequest struct {
	IsArchived bool `json:"is_archived"`
}

func (s *Server) handleArchiveClient(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	clientID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_id", "invalid client id")
		return
	}
	var req archiveClientRequest
	if err := decodeJSON(w, r, &req, 4*1024); err != nil {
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

	before, err := q.GetClientByID(r.Context(), sqlc.GetClientByIDParams{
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

	updated, err := q.SetClientArchived(r.Context(), sqlc.SetClientArchivedParams{
		OrganizationID: p.OrganizationID,
		ID:             clientID,
		IsArchived:     req.IsArchived,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to update client archive state")
		return
	}

	action := "client.archived"
	if !req.IsArchived {
		action = "client.restored"
	}
	if err := audit.Record(r.Context(), q, audit.Entry{
		OrganizationID: p.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "client",
		EntityID:       clientID,
		Action:         action,
		Before:         map[string]bool{"is_archived": before.IsArchived},
		After:          map[string]bool{"is_archived": updated.IsArchived},
		IPAddress:      ClientIP(r, s.cfg.TrustedProxies),
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to record audit log")
		return
	}

	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit archive state")
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

// ============================================================
// PROPERTIES (MULTI-PROPERTY PER CLIENT)
// ============================================================

type upsertPropertyRequest struct {
	Label             string   `json:"label"`
	AddressLine1      string   `json:"address_line1"`
	AddressLine2      string   `json:"address_line2"`
	City              string   `json:"city"`
	State             string   `json:"state"`
	PostalCode        string   `json:"postal_code"`
	Lat               *float64 `json:"lat"`
	Lng               *float64 `json:"lng"`
	GateCode          string   `json:"gate_code"`
	HasDogWarning     bool     `json:"has_dog_warning"`
	HazardNotes       string   `json:"hazard_notes"`
	ServiceNotes      string   `json:"service_notes"`
	DefaultRateCents  int64    `json:"default_rate_cents"`
	DefaultServiceDay *int16   `json:"default_service_day"`
	DefaultRouteOrder *int32   `json:"default_route_order"`
	Status            string   `json:"status"`
}

func validatePropertyReq(req *upsertPropertyRequest) (sqlc.PropertyStatus, int32, string) {
	req.AddressLine1 = strings.TrimSpace(req.AddressLine1)
	req.City = strings.TrimSpace(req.City)
	req.State = strings.TrimSpace(req.State)
	req.PostalCode = strings.TrimSpace(req.PostalCode)
	if req.AddressLine1 == "" || req.City == "" || req.State == "" || req.PostalCode == "" {
		return "", 0, "address_line1, city, state, and postal_code are required"
	}
	if req.DefaultRateCents < 0 {
		return "", 0, "default_rate_cents must be >= 0"
	}
	if req.DefaultServiceDay != nil && (*req.DefaultServiceDay < 0 || *req.DefaultServiceDay > 6) {
		return "", 0, "default_service_day must be between 0 (Sun) and 6 (Sat)"
	}
	status, ok := parsePropertyStatus(req.Status)
	if !ok {
		return "", 0, "status must be active, paused, or archived"
	}
	routeOrder := int32(1000)
	if req.DefaultRouteOrder != nil && *req.DefaultRouteOrder >= 0 {
		routeOrder = *req.DefaultRouteOrder
	}
	return status, routeOrder, ""
}

func (s *Server) handleGetProperty(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	propID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_id", "invalid property id")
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
	schedules, err := s.queries.ListSchedulesByProperty(r.Context(), sqlc.ListSchedulesByPropertyParams{
		OrganizationID: p.OrganizationID,
		PropertyID:     propID,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load property schedules")
		return
	}
	if schedules == nil {
		schedules = []sqlc.ServiceSchedule{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"property":  prop,
		"schedules": schedules,
	})
}

func (s *Server) handleCreateProperty(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	clientID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_id", "invalid client id")
		return
	}

	var req upsertPropertyRequest
	if err := decodeJSON(w, r, &req, 32*1024); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	status, routeOrder, valErr := validatePropertyReq(&req)
	if valErr != "" {
		writeError(w, http.StatusBadRequest, "validation_error", valErr)
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	q := s.queries.WithTx(tx)

	// Enforce tenant isolation: parent client MUST belong to caller's org.
	if _, err := q.GetClientByID(r.Context(), sqlc.GetClientByIDParams{
		OrganizationID: p.OrganizationID,
		ID:             clientID,
	}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "not_found", "client not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to verify client")
		return
	}

	prop, err := q.CreateProperty(r.Context(), sqlc.CreatePropertyParams{
		OrganizationID:    p.OrganizationID,
		ClientID:          clientID,
		Label:             strPtr(req.Label),
		AddressLine1:      req.AddressLine1,
		AddressLine2:      strPtr(req.AddressLine2),
		City:              req.City,
		State:             req.State,
		PostalCode:        req.PostalCode,
		Lat:               req.Lat,
		Lng:               req.Lng,
		GateCode:          strPtr(req.GateCode),
		HasDogWarning:     req.HasDogWarning,
		HazardNotes:       strPtr(req.HazardNotes),
		ServiceNotes:      strPtr(req.ServiceNotes),
		DefaultRateCents:  req.DefaultRateCents,
		DefaultServiceDay: req.DefaultServiceDay,
		DefaultRouteOrder: routeOrder,
		Status:            status,
	})
	if err != nil {
		s.logger.Error("create property failed", slog.Any("err", err))
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to create property")
		return
	}

	if err := audit.Record(r.Context(), q, audit.Entry{
		OrganizationID: p.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "property",
		EntityID:       prop.ID,
		Action:         "property.created",
		After:          prop,
		IPAddress:      ClientIP(r, s.cfg.TrustedProxies),
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to record audit log")
		return
	}

	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit property")
		return
	}
	if prop.Lat == nil || prop.Lng == nil {
		s.geocodePropertyAsync(p.OrganizationID, prop.ID, prop.AddressLine1, prop.City, prop.State, prop.PostalCode)
	}
	writeJSON(w, http.StatusCreated, prop)
}

func (s *Server) handleUpdateProperty(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	propID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_id", "invalid property id")
		return
	}

	var req upsertPropertyRequest
	if err := decodeJSON(w, r, &req, 32*1024); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	status, routeOrder, valErr := validatePropertyReq(&req)
	if valErr != "" {
		writeError(w, http.StatusBadRequest, "validation_error", valErr)
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	q := s.queries.WithTx(tx)

	before, err := q.GetPropertyByID(r.Context(), sqlc.GetPropertyByIDParams{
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
	if req.DefaultRouteOrder == nil {
		routeOrder = before.DefaultRouteOrder
	}
	addressChanged := !strings.EqualFold(before.AddressLine1, req.AddressLine1) ||
		!strings.EqualFold(before.City, req.City) ||
		!strings.EqualFold(before.State, req.State) ||
		!strings.EqualFold(before.PostalCode, req.PostalCode)
	if (req.Lat == nil || req.Lng == nil) && !addressChanged && before.Lat != nil && before.Lng != nil {
		req.Lat = before.Lat
		req.Lng = before.Lng
	}

	updated, err := q.UpdateProperty(r.Context(), sqlc.UpdatePropertyParams{
		OrganizationID:    p.OrganizationID,
		ID:                propID,
		Label:             strPtr(req.Label),
		AddressLine1:      req.AddressLine1,
		AddressLine2:      strPtr(req.AddressLine2),
		City:              req.City,
		State:             req.State,
		PostalCode:        req.PostalCode,
		Lat:               req.Lat,
		Lng:               req.Lng,
		GateCode:          strPtr(req.GateCode),
		HasDogWarning:     req.HasDogWarning,
		HazardNotes:       strPtr(req.HazardNotes),
		ServiceNotes:      strPtr(req.ServiceNotes),
		DefaultRateCents:  req.DefaultRateCents,
		DefaultServiceDay: req.DefaultServiceDay,
		DefaultRouteOrder: routeOrder,
		Status:            status,
	})
	if err != nil {
		s.logger.Error("update property failed", slog.Any("err", err))
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to update property")
		return
	}

	if err := audit.Record(r.Context(), q, audit.Entry{
		OrganizationID: p.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "property",
		EntityID:       propID,
		Action:         "property.updated",
		Before:         before,
		After:          updated,
		IPAddress:      ClientIP(r, s.cfg.TrustedProxies),
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to record audit log")
		return
	}

	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit property")
		return
	}
	if updated.Lat == nil || updated.Lng == nil {
		s.geocodePropertyAsync(p.OrganizationID, updated.ID, updated.AddressLine1, updated.City, updated.State, updated.PostalCode)
	}
	writeJSON(w, http.StatusOK, updated)
}

type archivePropertyRequest struct {
	IsArchived bool `json:"is_archived"`
}

func (s *Server) handleArchiveProperty(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	propID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_id", "invalid property id")
		return
	}
	var req archivePropertyRequest
	if err := decodeJSON(w, r, &req, 4*1024); err != nil {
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

	before, err := q.GetPropertyByID(r.Context(), sqlc.GetPropertyByIDParams{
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

	nextStatus := sqlc.PropertyStatusArchived
	action := "property.archived"
	if !req.IsArchived {
		nextStatus = sqlc.PropertyStatusActive
		action = "property.restored"
	}

	updated, err := q.SetPropertyStatus(r.Context(), sqlc.SetPropertyStatusParams{
		OrganizationID: p.OrganizationID,
		ID:             propID,
		Status:         nextStatus,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to update property status")
		return
	}

	if err := audit.Record(r.Context(), q, audit.Entry{
		OrganizationID: p.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "property",
		EntityID:       propID,
		Action:         action,
		Before:         map[string]any{"status": before.Status, "address": before.AddressLine1},
		After:          map[string]any{"status": updated.Status, "address": updated.AddressLine1},
		IPAddress:      ClientIP(r, s.cfg.TrustedProxies),
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to record audit log")
		return
	}

	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit property archive")
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

// ============================================================
// SERVICE CATALOG (ADD-ON PRESETS)
// ============================================================

func (s *Server) handleListCatalog(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	includeInactive := strings.EqualFold(r.URL.Query().Get("include_inactive"), "true")

	items, err := s.queries.ListServiceCatalog(r.Context(), sqlc.ListServiceCatalogParams{
		OrganizationID:  p.OrganizationID,
		IncludeInactive: includeInactive,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to list service catalog")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

type upsertCatalogRequest struct {
	Name              string `json:"name"`
	DefaultPriceCents int64  `json:"default_price_cents"`
	IsTaxable         *bool  `json:"is_taxable"`
	IsActive          *bool  `json:"is_active"`
}

func (s *Server) handleCreateCatalogItem(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	var req upsertCatalogRequest
	if err := decodeJSON(w, r, &req, 16*1024); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" || req.DefaultPriceCents < 0 {
		writeError(w, http.StatusBadRequest, "validation_error", "name and non-negative default_price_cents are required")
		return
	}
	taxable := true
	if req.IsTaxable != nil {
		taxable = *req.IsTaxable
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	q := s.queries.WithTx(tx)

	item, err := q.CreateServiceCatalogItem(r.Context(), sqlc.CreateServiceCatalogItemParams{
		OrganizationID:    p.OrganizationID,
		Name:              req.Name,
		DefaultPriceCents: req.DefaultPriceCents,
		IsTaxable:         taxable,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to create catalog item")
		return
	}

	_ = audit.Record(r.Context(), q, audit.Entry{
		OrganizationID: p.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "service_catalog",
		EntityID:       item.ID,
		Action:         "catalog.created",
		After:          item,
		IPAddress:      ClientIP(r, s.cfg.TrustedProxies),
	})
	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit catalog item")
		return
	}
	writeJSON(w, http.StatusCreated, item)
}

func (s *Server) handleUpdateCatalogItem(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	itemID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_id", "invalid catalog item id")
		return
	}
	var req upsertCatalogRequest
	if err := decodeJSON(w, r, &req, 16*1024); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" || req.DefaultPriceCents < 0 {
		writeError(w, http.StatusBadRequest, "validation_error", "name and non-negative default_price_cents are required")
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	q := s.queries.WithTx(tx)

	before, err := q.GetServiceCatalogItemByID(r.Context(), sqlc.GetServiceCatalogItemByIDParams{
		OrganizationID: p.OrganizationID,
		ID:             itemID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "not_found", "catalog item not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load catalog item")
		return
	}

	taxable := before.IsTaxable
	if req.IsTaxable != nil {
		taxable = *req.IsTaxable
	}
	active := before.IsActive
	if req.IsActive != nil {
		active = *req.IsActive
	}

	updated, err := q.UpdateServiceCatalogItem(r.Context(), sqlc.UpdateServiceCatalogItemParams{
		OrganizationID:    p.OrganizationID,
		ID:                itemID,
		Name:              req.Name,
		DefaultPriceCents: req.DefaultPriceCents,
		IsTaxable:         taxable,
		IsActive:          active,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to update catalog item")
		return
	}

	_ = audit.Record(r.Context(), q, audit.Entry{
		OrganizationID: p.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "service_catalog",
		EntityID:       itemID,
		Action:         "catalog.updated",
		Before:         before,
		After:          updated,
		IPAddress:      ClientIP(r, s.cfg.TrustedProxies),
	})
	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit catalog item")
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) handleDeactivateCatalogItem(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	itemID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_id", "invalid catalog item id")
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	q := s.queries.WithTx(tx)

	updated, err := q.DeactivateServiceCatalogItem(r.Context(), sqlc.DeactivateServiceCatalogItemParams{
		OrganizationID: p.OrganizationID,
		ID:             itemID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "not_found", "catalog item not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to deactivate catalog item")
		return
	}

	_ = audit.Record(r.Context(), q, audit.Entry{
		OrganizationID: p.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "service_catalog",
		EntityID:       itemID,
		Action:         "catalog.deactivated",
		After:          updated,
		IPAddress:      ClientIP(r, s.cfg.TrustedProxies),
	})
	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit deactivation")
		return
	}
	writeJSON(w, http.StatusOK, updated)
}
