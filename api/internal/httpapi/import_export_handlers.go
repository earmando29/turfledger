package httpapi

import (
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/peanutdevs/turfledger/api/internal/audit"
	"github.com/peanutdevs/turfledger/api/internal/db/sqlc"
)

const sampleCSVTemplate = `client_name,company_name,phone,email,preferred_contact,billing_preference,property_label,address,city,state,zip,rate,frequency,service_day,gate_code,dog_warning,hazard_notes,service_notes
Elena Morales,,512-555-0142,elena@example.com,sms,Pays via Zelle after service,Main Residence,1428 Cedar Ridge Dr,Austin,TX,78745,65.00,weekly,Tue,4829#,true,Two dogs in backyard - text before arriving,Mow 3.5 in and blow patio
Marcus Vance,Vance Rentals LLC,512-555-0198,marcus@example.com,email,Pays by check monthly / multi-cut,Rental #1,309 Oakwood Ave,Austin,TX,78704,75.00,biweekly,Thu,1104,false,,Keep AC unit clear
`

// csvParsedDraft holds normalized fields extracted from one CSV row.
type csvParsedDraft struct {
	ClientName        string `json:"client_name"`
	CompanyName       string `json:"company_name"`
	Phone             string `json:"phone"`
	Email             string `json:"email"`
	PreferredContact  string `json:"preferred_contact"`
	BillingPreference string `json:"billing_preference"`
	PropertyLabel     string `json:"property_label"`
	AddressLine1      string `json:"address_line1"`
	City              string `json:"city"`
	State             string `json:"state"`
	PostalCode        string `json:"postal_code"`
	RateCents         int64  `json:"rate_cents"`
	Frequency         string `json:"frequency"`
	ServiceDay        *int16 `json:"service_day,omitempty"`
	GateCode          string `json:"gate_code"`
	HasDogWarning     bool   `json:"has_dog_warning"`
	HazardNotes       string `json:"hazard_notes"`
	ServiceNotes      string `json:"service_notes"`
}

func (s *Server) handleCSVTemplate(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="turfledger-import-template.csv"`)
	_, _ = io.WriteString(w, sampleCSVTemplate)
}

func (s *Server) handleCSVImport(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())

	var csvReader io.Reader
	filename := "clients-import.csv"
	skipGeocode := strings.EqualFold(r.URL.Query().Get("skip_geocode"), "true")

	ct := r.Header.Get("Content-Type")
	if strings.HasPrefix(ct, "multipart/form-data") {
		if err := r.ParseMultipartForm(4 << 20); err != nil {
			writeError(w, http.StatusBadRequest, "invalid_multipart", "failed to read uploaded CSV file")
			return
		}
		file, hdr, err := r.FormFile("file")
		if err != nil {
			writeError(w, http.StatusBadRequest, "missing_file", "CSV file field 'file' is required")
			return
		}
		defer file.Close()
		if hdr != nil && hdr.Filename != "" {
			filename = hdr.Filename
		}
		csvReader = io.LimitReader(file, 2<<20)
	} else {
		var body struct {
			Filename    string `json:"filename"`
			CSVText     string `json:"csv_text"`
			SkipGeocode bool   `json:"skip_geocode"`
		}
		if err := decodeJSON(w, r, &body, 2<<20); err != nil {
			writeError(w, http.StatusBadRequest, "invalid_json", err.Error())
			return
		}
		if strings.TrimSpace(body.CSVText) == "" {
			writeError(w, http.StatusBadRequest, "validation_error", "csv_text is required")
			return
		}
		if body.Filename != "" {
			filename = body.Filename
		}
		if body.SkipGeocode {
			skipGeocode = true
		}
		csvReader = strings.NewReader(body.CSVText)
	}

	cr := csv.NewReader(csvReader)
	cr.FieldsPerRecord = -1
	cr.TrimLeadingSpace = true

	records, err := cr.ReadAll()
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_csv", "could not parse CSV: "+err.Error())
		return
	}
	if len(records) < 2 {
		writeError(w, http.StatusBadRequest, "empty_csv", "CSV must include a header row and at least 1 data row")
		return
	}
	if len(records) > 501 {
		writeError(w, http.StatusBadRequest, "too_many_rows", "CSV import is limited to 500 rows per upload")
		return
	}

	headers := make([]string, len(records[0]))
	for i, h := range records[0] {
		headers[i] = normalizeCSVHeader(strings.TrimPrefix(h, "\ufeff"))
	}

	// Preload existing clients by lowercase full_name so multi-property CSV rows merge under 1 client.
	existingClients, err := s.queries.ListClients(r.Context(), sqlc.ListClientsParams{
		OrganizationID:  p.OrganizationID,
		IncludeArchived: true,
		Search:          "",
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load existing clients")
		return
	}
	clientsByName := make(map[string]uuid.UUID, len(existingClients))
	for _, c := range existingClients {
		clientsByName[strings.ToLower(strings.TrimSpace(c.FullName))] = c.ID
	}

	importedClients := 0
	importedProps := 0
	importedSchedules := 0
	unresolvedCount := 0
	today := orgTodayDate(p.OrgTimezone)

	for rowIdx, row := range records[1:] {
		rowNum := rowIdx + 2 // 1-indexed including header
		rawMap := make(map[string]string, len(headers))
		nonEmpty := false
		for i, key := range headers {
			if i < len(row) {
				v := strings.TrimSpace(row[i])
				if v != "" {
					nonEmpty = true
				}
				rawMap[key] = v
			}
		}
		if !nonEmpty {
			continue
		}

		draft, errs := parseCSVRow(rawMap)
		var lat, lng *float64

		// Attempt public-domain US Census address verification when required fields are present.
		if len(errs) == 0 && !skipGeocode {
			la, ln, matched := s.geocoder.resolveUSCoordinates(r.Context(), draft.AddressLine1, draft.City, draft.State, draft.PostalCode)
			if matched {
				lat, lng = la, ln
			} else {
				errs = append(errs, "Address could not be verified — please review street/city/state/ZIP using autocomplete")
			}
		}

		if len(errs) > 0 {
			rawBytes, _ := json.Marshal(rawMap)
			draftBytes, _ := json.Marshal(draft)
			if _, qErr := s.queries.CreateImportResolutionItem(r.Context(), sqlc.CreateImportResolutionItemParams{
				OrganizationID:  p.OrganizationID,
				SourceFilename:  filename,
				RowNumber:       int32(rowNum),
				RawRow:          rawBytes,
				ParsedDraft:     draftBytes,
				ErrorReasons:    errs,
				CreatedByUserID: p.UserID,
			}); qErr != nil {
				s.logger.Error("queue import resolution item failed", slog.Any("err", qErr))
			} else {
				unresolvedCount++
			}
			continue
		}

		// Clean row: insert client (or reuse existing), property, and optional schedule in a tx.
		tx, txErr := s.pool.Begin(r.Context())
		if txErr != nil {
			unresolvedCount++
			continue
		}
		q := s.queries.WithTx(tx)

		nameKey := strings.ToLower(strings.TrimSpace(draft.ClientName))
		clientID, exists := clientsByName[nameKey]
		if !exists {
			contact, _ := parseContactMethod(draft.PreferredContact)
			createdClient, cErr := q.CreateClient(r.Context(), sqlc.CreateClientParams{
				OrganizationID:   p.OrganizationID,
				FullName:         draft.ClientName,
				CompanyName:      strPtr(draft.CompanyName),
				Phone:            strPtr(draft.Phone),
				Email:            strPtr(draft.Email),
				PreferredContact: contact,
				BillingNotes:     strPtr(draft.BillingPreference),
			})
			if cErr != nil {
				_ = tx.Rollback(r.Context())
				unresolvedCount++
				continue
			}
			clientID = createdClient.ID
			clientsByName[nameKey] = clientID
			importedClients++
		}

		prop, pErr := q.CreateProperty(r.Context(), sqlc.CreatePropertyParams{
			OrganizationID:    p.OrganizationID,
			ClientID:          clientID,
			Label:             strPtr(draft.PropertyLabel),
			AddressLine1:      draft.AddressLine1,
			City:              draft.City,
			State:             draft.State,
			PostalCode:        draft.PostalCode,
			Lat:               lat,
			Lng:               lng,
			GateCode:          strPtr(draft.GateCode),
			HasDogWarning:     draft.HasDogWarning,
			HazardNotes:       strPtr(draft.HazardNotes),
			ServiceNotes:      strPtr(draft.ServiceNotes),
			DefaultRateCents:  draft.RateCents,
			DefaultServiceDay: draft.ServiceDay,
			DefaultRouteOrder: 1000,
			Status:            sqlc.PropertyStatusActive,
		})
		if pErr != nil {
			_ = tx.Rollback(r.Context())
			unresolvedCount++
			continue
		}
		importedProps++

		if kind, ok := parseRecurrenceKind(draft.Frequency); ok {
			if _, sErr := q.CreateSchedule(r.Context(), sqlc.CreateScheduleParams{
				OrganizationID: p.OrganizationID,
				PropertyID:     prop.ID,
				Title:          "Standard Lawn Service",
				RecurrenceKind: kind,
				DayOfWeek:      draft.ServiceDay,
				AnchorDate:     pgDate(today),
				IsActive:       true,
			}); sErr == nil {
				importedSchedules++
			}
		}

		if err := tx.Commit(r.Context()); err != nil {
			unresolvedCount++
			continue
		}
	}

	if importedSchedules > 0 {
		_ = s.materializeSchedulesForOrg(r.Context(), p.OrganizationID, p.OrgDefaultTaxBps, today, today.AddDate(0, 0, defaultHorizonDays))
	}

	_ = audit.Record(r.Context(), s.queries, audit.Entry{
		OrganizationID: p.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "organization",
		EntityID:       p.OrganizationID,
		Action:         "import.csv_completed",
		After: map[string]any{
			"filename":               filename,
			"imported_clients":       importedClients,
			"imported_properties":    importedProps,
			"imported_schedules":     importedSchedules,
			"needs_resolution_count": unresolvedCount,
		},
		IPAddress: ClientIP(r, s.cfg.TrustedProxies),
	})

	writeJSON(w, http.StatusOK, map[string]any{
		"filename":               filename,
		"imported_clients":       importedClients,
		"imported_properties":    importedProps,
		"imported_schedules":     importedSchedules,
		"needs_resolution_count": unresolvedCount,
	})
}

func (s *Server) handleListImportResolutions(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	items, err := s.queries.ListPendingImportResolutions(r.Context(), p.OrganizationID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load resolution queue")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

type resolveImportRequest struct {
	Client   upsertClientRequest   `json:"client"`
	Property upsertPropertyRequest `json:"property"`
	Schedule *struct {
		Enabled        bool   `json:"enabled"`
		RecurrenceKind string `json:"recurrence_kind"`
		IntervalDays   *int32 `json:"interval_days"`
		DayOfWeek      *int16 `json:"day_of_week"`
		AnchorDate     string `json:"anchor_date"`
	} `json:"schedule"`
}

func (s *Server) handleResolveImportItem(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	resID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_id", "invalid resolution id")
		return
	}

	var req resolveImportRequest
	if err := decodeJSON(w, r, &req, 32*1024); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_json", err.Error())
		return
	}
	req.Client.FullName = strings.TrimSpace(req.Client.FullName)
	if req.Client.FullName == "" {
		writeError(w, http.StatusBadRequest, "validation_error", "client.full_name is required")
		return
	}
	contact, ok := parseContactMethod(req.Client.PreferredContact)
	if !ok {
		writeError(w, http.StatusBadRequest, "validation_error", "invalid preferred_contact")
		return
	}
	propStatus, routeOrder, valErr := validatePropertyReq(&req.Property)
	if valErr != "" {
		writeError(w, http.StatusBadRequest, "validation_error", valErr)
		return
	}

	if req.Property.Lat == nil || req.Property.Lng == nil {
		if lat, lng, ok := s.geocoder.resolveUSCoordinates(r.Context(), req.Property.AddressLine1, req.Property.City, req.Property.State, req.Property.PostalCode); ok {
			req.Property.Lat = lat
			req.Property.Lng = lng
		}
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start transaction")
		return
	}
	defer tx.Rollback(r.Context())
	q := s.queries.WithTx(tx)

	if _, err := q.GetImportResolutionByID(r.Context(), sqlc.GetImportResolutionByIDParams{
		OrganizationID: p.OrganizationID,
		ID:             resID,
	}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "not_found", "resolution item not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to load resolution item")
		return
	}

	// Reuse existing client if exact name exists in org.
	existing, _ := q.ListClients(r.Context(), sqlc.ListClientsParams{
		OrganizationID:  p.OrganizationID,
		IncludeArchived: true,
		Search:          req.Client.FullName,
	})
	var clientID uuid.UUID
	for _, c := range existing {
		if strings.EqualFold(strings.TrimSpace(c.FullName), req.Client.FullName) {
			clientID = c.ID
			break
		}
	}
	if clientID == uuid.Nil {
		createdClient, err := q.CreateClient(r.Context(), sqlc.CreateClientParams{
			OrganizationID:   p.OrganizationID,
			FullName:         req.Client.FullName,
			CompanyName:      strPtr(req.Client.CompanyName),
			Phone:            strPtr(req.Client.Phone),
			Email:            strPtr(req.Client.Email),
			PreferredContact: contact,
			BillingNotes:     strPtr(req.Client.BillingNotes),
		})
		if err != nil {
			writeError(w, http.StatusInternalServerError, "internal_error", "failed to create client")
			return
		}
		clientID = createdClient.ID
	}

	prop, err := q.CreateProperty(r.Context(), sqlc.CreatePropertyParams{
		OrganizationID:    p.OrganizationID,
		ClientID:          clientID,
		Label:             strPtr(req.Property.Label),
		AddressLine1:      req.Property.AddressLine1,
		AddressLine2:      strPtr(req.Property.AddressLine2),
		City:              req.Property.City,
		State:             req.Property.State,
		PostalCode:        req.Property.PostalCode,
		Lat:               req.Property.Lat,
		Lng:               req.Property.Lng,
		GateCode:          strPtr(req.Property.GateCode),
		HasDogWarning:     req.Property.HasDogWarning,
		HazardNotes:       strPtr(req.Property.HazardNotes),
		ServiceNotes:      strPtr(req.Property.ServiceNotes),
		DefaultRateCents:  req.Property.DefaultRateCents,
		DefaultServiceDay: req.Property.DefaultServiceDay,
		DefaultRouteOrder: routeOrder,
		Status:            propStatus,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to create property")
		return
	}

	createdSched := false
	today := orgTodayDate(p.OrgTimezone)
	if req.Schedule != nil && req.Schedule.Enabled {
		if kind, ok := parseRecurrenceKind(req.Schedule.RecurrenceKind); ok {
			anchor := today
			if t, err := parseDateParam(req.Schedule.AnchorDate); err == nil {
				anchor = t
			}
			if _, err := q.CreateSchedule(r.Context(), sqlc.CreateScheduleParams{
				OrganizationID: p.OrganizationID,
				PropertyID:     prop.ID,
				Title:          "Standard Lawn Service",
				RecurrenceKind: kind,
				IntervalDays:   req.Schedule.IntervalDays,
				DayOfWeek:      req.Schedule.DayOfWeek,
				AnchorDate:     pgDate(anchor),
				IsActive:       true,
			}); err == nil {
				createdSched = true
			}
		}
	}

	if _, err := q.MarkImportResolutionResolved(r.Context(), sqlc.MarkImportResolutionResolvedParams{
		OrganizationID:     p.OrganizationID,
		ID:                 resID,
		ResolvedClientID:   uuid.NullUUID{UUID: clientID, Valid: true},
		ResolvedPropertyID: uuid.NullUUID{UUID: prop.ID, Valid: true},
	}); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to mark resolution resolved")
		return
	}

	_ = audit.Record(r.Context(), q, audit.Entry{
		OrganizationID: p.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "property",
		EntityID:       prop.ID,
		Action:         "import.resolution_resolved",
		After:          map[string]any{"resolution_id": resID, "client_id": clientID, "property_id": prop.ID},
		IPAddress:      ClientIP(r, s.cfg.TrustedProxies),
	})

	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit resolution")
		return
	}
	if createdSched {
		_ = s.materializeSchedulesForOrg(r.Context(), p.OrganizationID, p.OrgDefaultTaxBps, today, today.AddDate(0, 0, defaultHorizonDays))
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"client_id":   clientID,
		"property_id": prop.ID,
	})
}

func (s *Server) handleDismissImportItem(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	resID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_id", "invalid resolution id")
		return
	}
	updated, err := s.queries.DismissImportResolution(r.Context(), sqlc.DismissImportResolutionParams{
		OrganizationID: p.OrganizationID,
		ID:             resID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusNotFound, "not_found", "resolution item not found")
			return
		}
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to dismiss resolution item")
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

// ============================================================
// PER-ADMIN ORG BACKUP EXPORT & RESTORE (.turfledger.json)
// ============================================================

type orgBackupBundle struct {
	SchemaVersion      int                      `json:"schema_version"`
	ExportedAt         time.Time                `json:"exported_at"`
	Organization       map[string]any           `json:"organization"`
	ServiceCatalog     []sqlc.ServiceCatalog    `json:"service_catalog"`
	Clients            []sqlc.Client            `json:"clients"`
	Properties         []sqlc.Property          `json:"properties"`
	ServiceSchedules   []sqlc.ServiceSchedule   `json:"service_schedules"`
	Jobs               []sqlc.Job               `json:"jobs"`
	JobLineItems       []sqlc.JobLineItem       `json:"job_line_items"`
	Payments           []sqlc.Payment           `json:"payments"`
	PaymentAllocations []sqlc.PaymentAllocation `json:"payment_allocations"`
}

func (s *Server) handleBackupExport(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	ctx := r.Context()

	catalog, err := s.queries.ExportOrgCatalog(ctx, p.OrganizationID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to export catalog")
		return
	}
	clients, err := s.queries.ExportOrgClients(ctx, p.OrganizationID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to export clients")
		return
	}
	props, err := s.queries.ExportOrgProperties(ctx, p.OrganizationID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to export properties")
		return
	}
	scheds, err := s.queries.ExportOrgSchedules(ctx, p.OrganizationID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to export schedules")
		return
	}
	jobs, err := s.queries.ExportOrgJobs(ctx, p.OrganizationID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to export jobs")
		return
	}
	lineItems, err := s.queries.ExportOrgJobLineItems(ctx, p.OrganizationID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to export job line items")
		return
	}
	payments, err := s.queries.ExportOrgPayments(ctx, p.OrganizationID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to export payments")
		return
	}
	allocs, err := s.queries.ExportOrgPaymentAllocations(ctx, p.OrganizationID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to export payment allocations")
		return
	}

	bundle := orgBackupBundle{
		SchemaVersion: 1,
		ExportedAt:    time.Now().UTC(),
		Organization: map[string]any{
			"name":            p.OrgName,
			"slug":            p.OrgSlug,
			"timezone":        p.OrgTimezone,
			"default_tax_bps": p.OrgDefaultTaxBps,
		},
		ServiceCatalog:     catalog,
		Clients:            clients,
		Properties:         props,
		ServiceSchedules:   scheds,
		Jobs:               jobs,
		JobLineItems:       lineItems,
		Payments:           payments,
		PaymentAllocations: allocs,
	}

	_ = audit.Record(ctx, s.queries, audit.Entry{
		OrganizationID: p.OrganizationID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "organization",
		EntityID:       p.OrganizationID,
		Action:         "backup.exported",
		After: map[string]int{
			"clients":    len(clients),
			"properties": len(props),
			"jobs":       len(jobs),
			"payments":   len(payments),
		},
		IPAddress: ClientIP(r, s.cfg.TrustedProxies),
	})

	fname := fmt.Sprintf("turfledger-%s-%s.turfledger.json", p.OrgSlug, time.Now().Format("2006-01-02"))
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, fname))
	enc := json.NewEncoder(w)
	enc.SetIndent("", "  ")
	_ = enc.Encode(bundle)
}

func (s *Server) handleBackupImport(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	var bundle orgBackupBundle
	if err := decodeJSON(w, r, &bundle, 10<<20); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_backup", "invalid backup JSON: "+err.Error())
		return
	}
	if bundle.SchemaVersion != 1 {
		writeError(w, http.StatusBadRequest, "unsupported_schema", fmt.Sprintf("unsupported backup schema_version %d", bundle.SchemaVersion))
		return
	}

	tx, err := s.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to start restore transaction")
		return
	}
	defer tx.Rollback(r.Context())

	orgID := p.OrganizationID
	var restoredClients, restoredProps, restoredScheds, restoredJobs, restoredPayments int

	// 1. Service Catalog
	for _, it := range bundle.ServiceCatalog {
		_, _ = tx.Exec(r.Context(), `
			INSERT INTO service_catalog (id, organization_id, name, default_price_cents, is_taxable, is_active, created_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (id) DO NOTHING`,
			it.ID, orgID, it.Name, it.DefaultPriceCents, it.IsTaxable, it.IsActive, it.CreatedAt)
	}
	// 2. Clients
	for _, c := range bundle.Clients {
		tag, err := tx.Exec(r.Context(), `
			INSERT INTO clients (id, organization_id, full_name, company_name, phone, email, preferred_contact, billing_notes, is_archived, created_at, updated_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT (id) DO NOTHING`,
			c.ID, orgID, c.FullName, c.CompanyName, c.Phone, c.Email, c.PreferredContact, c.BillingNotes, c.IsArchived, c.CreatedAt, c.UpdatedAt)
		if err == nil && tag.RowsAffected() > 0 {
			restoredClients++
		}
	}
	// 3. Properties
	for _, pr := range bundle.Properties {
		tag, err := tx.Exec(r.Context(), `
			INSERT INTO properties (id, organization_id, client_id, label, address_line1, address_line2, city, state, postal_code, lat, lng, gate_code, has_dog_warning, hazard_notes, service_notes, default_rate_cents, default_service_day, default_route_order, status, created_at, updated_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21) ON CONFLICT (id) DO NOTHING`,
			pr.ID, orgID, pr.ClientID, pr.Label, pr.AddressLine1, pr.AddressLine2, pr.City, pr.State, pr.PostalCode, pr.Lat, pr.Lng, pr.GateCode, pr.HasDogWarning, pr.HazardNotes, pr.ServiceNotes, pr.DefaultRateCents, pr.DefaultServiceDay, pr.DefaultRouteOrder, pr.Status, pr.CreatedAt, pr.UpdatedAt)
		if err == nil && tag.RowsAffected() > 0 {
			restoredProps++
		}
	}
	// 4. Schedules
	for _, sc := range bundle.ServiceSchedules {
		tag, err := tx.Exec(r.Context(), `
			INSERT INTO service_schedules (id, organization_id, property_id, title, recurrence_kind, interval_days, day_of_week, anchor_date, price_override_cents, is_active, paused_until, effective_until, created_at, updated_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) ON CONFLICT (id) DO NOTHING`,
			sc.ID, orgID, sc.PropertyID, sc.Title, sc.RecurrenceKind, sc.IntervalDays, sc.DayOfWeek, sc.AnchorDate, sc.PriceOverrideCents, sc.IsActive, sc.PausedUntil, sc.EffectiveUntil, sc.CreatedAt, sc.UpdatedAt)
		if err == nil && tag.RowsAffected() > 0 {
			restoredScheds++
		}
	}
	// 5. Jobs
	for _, jb := range bundle.Jobs {
		tag, err := tx.Exec(r.Context(), `
			INSERT INTO jobs (id, organization_id, client_id, property_id, schedule_id, original_anchor_date, scheduled_date, route_order, status, is_waived, subtotal_cents, tax_rate_bps, tax_cents, total_cents, completion_notes, completed_at, created_at, updated_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) ON CONFLICT (id) DO NOTHING`,
			jb.ID, orgID, jb.ClientID, jb.PropertyID, jb.ScheduleID, jb.OriginalAnchorDate, jb.ScheduledDate, jb.RouteOrder, jb.Status, jb.IsWaived, jb.SubtotalCents, jb.TaxRateBps, jb.TaxCents, jb.TotalCents, jb.CompletionNotes, jb.CompletedAt, jb.CreatedAt, jb.UpdatedAt)
		if err == nil && tag.RowsAffected() > 0 {
			restoredJobs++
		}
	}
	// 6. Job Line Items
	for _, li := range bundle.JobLineItems {
		_, _ = tx.Exec(r.Context(), `
			INSERT INTO job_line_items (id, organization_id, job_id, catalog_item_id, description, quantity, unit_price_cents, line_total_cents, is_taxable, sort_order, created_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT (id) DO NOTHING`,
			li.ID, orgID, li.JobID, li.CatalogItemID, li.Description, li.Quantity, li.UnitPriceCents, li.LineTotalCents, li.IsTaxable, li.SortOrder, li.CreatedAt)
	}
	// 7. Payments
	for _, pay := range bundle.Payments {
		tag, err := tx.Exec(r.Context(), `
			INSERT INTO payments (id, organization_id, client_id, amount_cents, method, reference_number, received_at, notes, status, voided_at, void_reason, recorded_by_user_id, created_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) ON CONFLICT (id) DO NOTHING`,
			pay.ID, orgID, pay.ClientID, pay.AmountCents, pay.Method, pay.ReferenceNumber, pay.ReceivedAt, pay.Notes, pay.Status, pay.VoidedAt, pay.VoidReason, p.UserID, pay.CreatedAt)
		if err == nil && tag.RowsAffected() > 0 {
			restoredPayments++
		}
	}
	// 8. Payment Allocations
	for _, al := range bundle.PaymentAllocations {
		_, _ = tx.Exec(r.Context(), `
			INSERT INTO payment_allocations (id, organization_id, payment_id, job_id, amount_cents, created_at)
			VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING`,
			al.ID, orgID, al.PaymentID, al.JobID, al.AmountCents, al.CreatedAt)
	}

	q := s.queries.WithTx(tx)
	_ = audit.Record(r.Context(), q, audit.Entry{
		OrganizationID: orgID,
		ActorUserID:    uuid.NullUUID{UUID: p.UserID, Valid: true},
		ActorRole:      string(p.Role),
		EntityType:     "organization",
		EntityID:       orgID,
		Action:         "backup.imported",
		After: map[string]int{
			"clients":    restoredClients,
			"properties": restoredProps,
			"schedules":  restoredScheds,
			"jobs":       restoredJobs,
			"payments":   restoredPayments,
		},
		IPAddress: ClientIP(r, s.cfg.TrustedProxies),
	})

	if err := tx.Commit(r.Context()); err != nil {
		s.logger.Error("commit backup restore failed", slog.Any("err", err))
		writeError(w, http.StatusInternalServerError, "internal_error", "failed to commit backup restore")
		return
	}

	writeJSON(w, http.StatusOK, map[string]int{
		"restored_clients":    restoredClients,
		"restored_properties": restoredProps,
		"restored_schedules":  restoredScheds,
		"restored_jobs":       restoredJobs,
		"restored_payments":   restoredPayments,
	})
}

// ============================================================
// CSV PARSING HELPERS
// ============================================================

func normalizeCSVHeader(h string) string {
	s := strings.ToLower(strings.TrimSpace(h))
	s = strings.ReplaceAll(s, " ", "_")
	s = strings.ReplaceAll(s, "-", "_")
	switch s {
	case "name", "client", "full_name", "customer", "customer_name":
		return "client_name"
	case "company", "business", "hoa":
		return "company_name"
	case "phone_number", "mobile", "cell", "tel":
		return "phone"
	case "contact", "contact_method":
		return "preferred_contact"
	case "payment_method", "billing_notes", "billing", "payment":
		return "billing_preference"
	case "label", "house_label", "property":
		return "property_label"
	case "street", "street_address", "address_line1", "address1":
		return "address"
	case "zip_code", "postal", "postal_code", "zipcode":
		return "zip"
	case "price", "cut_rate", "standard_rate", "rate_dollars":
		return "rate"
	case "cadence", "recurrence", "schedule":
		return "frequency"
	case "day", "day_of_week", "weekday":
		return "service_day"
	case "gate", "code":
		return "gate_code"
	case "dog", "has_dog", "has_dog_warning":
		return "dog_warning"
	case "hazards", "dog_notes":
		return "hazard_notes"
	case "notes", "instructions", "mow_notes":
		return "service_notes"
	default:
		return s
	}
}

func parseCSVRow(row map[string]string) (csvParsedDraft, []string) {
	var errs []string
	d := csvParsedDraft{
		ClientName:        row["client_name"],
		CompanyName:       row["company_name"],
		Phone:             row["phone"],
		Email:             row["email"],
		PreferredContact:  row["preferred_contact"],
		BillingPreference: row["billing_preference"],
		PropertyLabel:     row["property_label"],
		AddressLine1:      row["address"],
		City:              row["city"],
		State:             normalizeState(row["state"]),
		PostalCode:        row["zip"],
		Frequency:         strings.ToLower(row["frequency"]),
		GateCode:          row["gate_code"],
		HazardNotes:       row["hazard_notes"],
		ServiceNotes:      row["service_notes"],
	}
	if d.PreferredContact == "" {
		d.PreferredContact = "sms"
	}
	if d.ClientName == "" {
		errs = append(errs, "Missing client name")
	}
	if d.AddressLine1 == "" {
		errs = append(errs, "Missing street address")
	}
	if d.City == "" {
		errs = append(errs, "Missing city")
	}
	if d.State == "" {
		errs = append(errs, "Missing state")
	}
	if d.PostalCode == "" {
		errs = append(errs, "Missing ZIP code")
	}

	rateRaw := strings.TrimSpace(strings.TrimPrefix(row["rate"], "$"))
	if rateRaw == "" {
		d.RateCents = 0
	} else {
		f, err := strconv.ParseFloat(rateRaw, 64)
		if err != nil || f < 0 {
			errs = append(errs, fmt.Sprintf("Invalid rate %q", row["rate"]))
		} else {
			d.RateCents = int64(math.Round(f * 100))
		}
	}

	dogRaw := strings.ToLower(strings.TrimSpace(row["dog_warning"]))
	d.HasDogWarning = dogRaw == "true" || dogRaw == "yes" || dogRaw == "y" || dogRaw == "1"

	if dayStr := strings.ToLower(strings.TrimSpace(row["service_day"])); dayStr != "" {
		if dow, ok := parseWeekdayName(dayStr); ok {
			d.ServiceDay = &dow
		}
	}

	return d, errs
}

func parseWeekdayName(s string) (int16, bool) {
	switch {
	case strings.HasPrefix(s, "sun"), strings.HasPrefix(s, "dom"):
		return 0, true
	case strings.HasPrefix(s, "mon"), strings.HasPrefix(s, "lun"):
		return 1, true
	case strings.HasPrefix(s, "tue"), strings.HasPrefix(s, "mar"):
		return 2, true
	case strings.HasPrefix(s, "wed"), strings.HasPrefix(s, "mi"):
		return 3, true
	case strings.HasPrefix(s, "thu"), strings.HasPrefix(s, "jue"):
		return 4, true
	case strings.HasPrefix(s, "fri"), strings.HasPrefix(s, "vie"):
		return 5, true
	case strings.HasPrefix(s, "sat"), strings.HasPrefix(s, "sáb"), strings.HasPrefix(s, "sab"):
		return 6, true
	default:
		if n, err := strconv.Atoi(s); err == nil && n >= 0 && n <= 6 {
			return int16(n), true
		}
		return 0, false
	}
}
