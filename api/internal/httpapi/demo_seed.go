package httpapi

import (
	"context"

	"github.com/google/uuid"
	"github.com/peanutdevs/turfledger/api/internal/audit"
	"github.com/peanutdevs/turfledger/api/internal/db/sqlc"
)

func i16Ptr(v int16) *int16 { return &v }

// seedDemoCRMIfEmpty populates realistic landscaping clients, multi-properties (including
// gate codes & dog hazard warnings), service catalog add-ons, and recurring schedules so
// Today's Route is immediately alive in the Portfolio Demo org.
func (s *Server) seedDemoCRMIfEmpty(ctx context.Context, orgID, actorUserID uuid.UUID) error {
	count, err := s.queries.CountClientsByOrg(ctx, orgID)
	if err != nil {
		return err
	}
	if count > 0 {
		// Ensure existing demo orgs upgraded from Milestone 2 also receive starter schedules.
		return s.seedDemoSchedulesIfEmpty(ctx, orgID, actorUserID)
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	q := s.queries.WithTx(tx)

	// Re-check inside tx to avoid duplicate seeding under concurrent demo clicks.
	count, err = q.CountClientsByOrg(ctx, orgID)
	if err != nil || count > 0 {
		return err
	}

	// 1. Service Catalog add-on presets
	catalogPresets := []struct {
		name  string
		cents int64
	}{
		{"Hedge & Bush Trimming", 4500},
		{"Leaf Bagging & Haul-Away", 3500},
		{"Flower Bed Weeding", 4000},
		{"Mulch Touch-Up (per yard)", 8500},
		{"Overgrown Grass Surcharge", 2500},
	}
	for _, item := range catalogPresets {
		if _, err := q.CreateServiceCatalogItem(ctx, sqlc.CreateServiceCatalogItemParams{
			OrganizationID:    orgID,
			Name:              item.name,
			DefaultPriceCents: item.cents,
			IsTaxable:         true,
		}); err != nil {
			return err
		}
	}

	// 2. Realistic clients + multi-property landlords + dog/gate warnings
	c1, err := q.CreateClient(ctx, sqlc.CreateClientParams{
		OrganizationID:   orgID,
		FullName:         "Elena Morales",
		Phone:            strPtr("512-555-0142"),
		Email:            strPtr("elena.morales@example.com"),
		PreferredContact: sqlc.ContactMethodSms,
		BillingNotes:     strPtr("Pays via Zelle after service"),
	})
	if err != nil {
		return err
	}
	if _, err := q.CreateProperty(ctx, sqlc.CreatePropertyParams{
		OrganizationID:    orgID,
		ClientID:          c1.ID,
		Label:             strPtr("Main Residence"),
		AddressLine1:      "1428 Cedar Ridge Dr",
		City:              "Austin",
		State:             "TX",
		PostalCode:        "78745",
		GateCode:          strPtr("4829#"),
		HasDogWarning:     true,
		HazardNotes:       strPtr("Two German Shepherds in backyard — text Elena 15 min before arrival to bring dogs inside."),
		ServiceNotes:      strPtr("Mow at 3.5\", edge driveway + walkway, blow patio furniture clean."),
		DefaultRateCents:  6500,
		DefaultServiceDay: i16Ptr(2), // Tuesday
		DefaultRouteOrder: 10,
		Status:            sqlc.PropertyStatusActive,
	}); err != nil {
		return err
	}

	c2, err := q.CreateClient(ctx, sqlc.CreateClientParams{
		OrganizationID:   orgID,
		FullName:         "Marcus Vance",
		CompanyName:      strPtr("Vance Rental Properties LLC"),
		Phone:            strPtr("512-555-0198"),
		Email:            strPtr("marcus@vancerentals.example.com"),
		PreferredContact: sqlc.ContactMethodEmail,
		BillingNotes:     strPtr("Pays by check monthly / multi-cut"),
	})
	if err != nil {
		return err
	}
	if _, err := q.CreateProperty(ctx, sqlc.CreatePropertyParams{
		OrganizationID:    orgID,
		ClientID:          c2.ID,
		Label:             strPtr("Rental #1 — Oakwood Duplex"),
		AddressLine1:      "309 Oakwood Ave",
		City:              "Austin",
		State:             "TX",
		PostalCode:        "78704",
		GateCode:          strPtr("Padlock 1104"),
		HasDogWarning:     false,
		ServiceNotes:      strPtr("Biweekly cut. Keep AC condenser clear of clippings."),
		DefaultRateCents:  7500,
		DefaultServiceDay: i16Ptr(2),
		DefaultRouteOrder: 20,
		Status:            sqlc.PropertyStatusActive,
	}); err != nil {
		return err
	}
	if _, err := q.CreateProperty(ctx, sqlc.CreatePropertyParams{
		OrganizationID:    orgID,
		ClientID:          c2.ID,
		Label:             strPtr("Rental #2 — Barton Hills"),
		AddressLine1:      "2210 Barton Creek Blvd",
		City:              "Austin",
		State:             "TX",
		PostalCode:        "78704",
		HasDogWarning:     false,
		HazardNotes:       strPtr("Low-hanging oak branch near left fence gate; watch ROPS bar."),
		ServiceNotes:      strPtr("Front & back mow + trim around pool fence."),
		DefaultRateCents:  8500,
		DefaultServiceDay: i16Ptr(4), // Thursday
		DefaultRouteOrder: 30,
		Status:            sqlc.PropertyStatusActive,
	}); err != nil {
		return err
	}

	c3, err := q.CreateClient(ctx, sqlc.CreateClientParams{
		OrganizationID:   orgID,
		FullName:         "Sandra Kowalski",
		Phone:            strPtr("512-555-0174"),
		Email:            strPtr("sandra.k@example.com"),
		PreferredContact: sqlc.ContactMethodCall,
		BillingNotes:     strPtr("Leaves cash envelope at door"),
	})
	if err != nil {
		return err
	}
	if _, err := q.CreateProperty(ctx, sqlc.CreatePropertyParams{
		OrganizationID:    orgID,
		ClientID:          c3.ID,
		Label:             strPtr("Home"),
		AddressLine1:      "814 Meadowlark Ln",
		City:              "Austin",
		State:             "TX",
		PostalCode:        "78748",
		HasDogWarning:     true,
		HazardNotes:       strPtr("Friendly beagle — double-check side latch closes tightly!"),
		ServiceNotes:      strPtr("Bag backyard clippings for compost bin."),
		DefaultRateCents:  5500,
		DefaultServiceDay: i16Ptr(3), // Wednesday
		DefaultRouteOrder: 40,
		Status:            sqlc.PropertyStatusActive,
	}); err != nil {
		return err
	}

	c4, err := q.CreateClient(ctx, sqlc.CreateClientParams{
		OrganizationID:   orgID,
		FullName:         "David & Priya Patel",
		Phone:            strPtr("512-555-0163"),
		Email:            strPtr("patel.family@example.com"),
		PreferredContact: sqlc.ContactMethodSms,
		BillingNotes:     strPtr("Pays via Venmo after service"),
	})
	if err != nil {
		return err
	}
	if _, err := q.CreateProperty(ctx, sqlc.CreatePropertyParams{
		OrganizationID:    orgID,
		ClientID:          c4.ID,
		Label:             strPtr("Main Residence"),
		AddressLine1:      "5104 Cypress Creek Rd",
		City:              "Austin",
		State:             "TX",
		PostalCode:        "78749",
		GateCode:          strPtr("7712*"),
		HasDogWarning:     false,
		ServiceNotes:      strPtr("Large corner lot — trim along stone retaining wall."),
		DefaultRateCents:  9000,
		DefaultServiceDay: i16Ptr(5), // Friday
		DefaultRouteOrder: 50,
		Status:            sqlc.PropertyStatusPaused,
	}); err != nil {
		return err
	}

	_ = audit.Record(ctx, q, audit.Entry{
		OrganizationID: orgID,
		ActorUserID:    uuid.NullUUID{UUID: actorUserID, Valid: true},
		ActorRole:      string(sqlc.OrgRoleOwner),
		EntityType:     "organization",
		EntityID:       orgID,
		Action:         "demo.crm_seeded",
		After:          map[string]int{"clients": 4, "properties": 5, "catalog_items": len(catalogPresets)},
	})

	if err := tx.Commit(ctx); err != nil {
		return err
	}
	return s.seedDemoSchedulesIfEmpty(ctx, orgID, actorUserID)
}

func (s *Server) seedDemoSchedulesIfEmpty(ctx context.Context, orgID, actorUserID uuid.UUID) error {
	schedCount, err := s.queries.CountSchedulesByOrg(ctx, orgID)
	if err != nil || schedCount > 0 {
		return err
	}
	props, err := s.queries.ListActivePropertiesByOrg(ctx, orgID)
	if err != nil || len(props) == 0 {
		return err
	}

	today := orgTodayDate("America/Chicago")
	todayDow := int16(today.Weekday())
	tomorrow := today.AddDate(0, 0, 1)
	tomorrowDow := int16(tomorrow.Weekday())

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	q := s.queries.WithTx(tx)

	// Anchor first 3 active properties on Today (weekly & biweekly) and any remaining on Tomorrow
	// so Today's Route always opens with realistic stops ready to test.
	for i, prop := range props {
		kind := sqlc.RecurrenceKindWeekly
		title := "Weekly Mow, Edge & Blow"
		anchor := today
		dow := todayDow
		if i == 1 {
			kind = sqlc.RecurrenceKindBiweekly
			title = "Biweekly Lawn Maintenance"
		} else if i >= 3 {
			anchor = tomorrow
			dow = tomorrowDow
			title = "Weekly Lawn Service"
		}
		if _, err := q.CreateSchedule(ctx, sqlc.CreateScheduleParams{
			OrganizationID: orgID,
			PropertyID:     prop.ID,
			Title:          title,
			RecurrenceKind: kind,
			DayOfWeek:      &dow,
			AnchorDate:     pgDate(anchor),
			IsActive:       true,
		}); err != nil {
			return err
		}
	}

	_ = audit.Record(ctx, q, audit.Entry{
		OrganizationID: orgID,
		ActorUserID:    uuid.NullUUID{UUID: actorUserID, Valid: true},
		ActorRole:      string(sqlc.OrgRoleOwner),
		EntityType:     "organization",
		EntityID:       orgID,
		Action:         "demo.schedules_seeded",
		After:          map[string]int{"schedules": len(props)},
	})

	if err := tx.Commit(ctx); err != nil {
		return err
	}
	return s.materializeSchedulesForOrg(ctx, orgID, 0, today, today.AddDate(0, 0, defaultHorizonDays))
}
