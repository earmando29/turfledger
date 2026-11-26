package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/peanutdevs/turfledger/api/internal/db/sqlc"
)

// AddressSuggestion is a normalized US street address suggestion for interactive autocomplete.
type AddressSuggestion struct {
	Display      string `json:"display"`
	AddressLine1 string `json:"address_line1"`
	City         string `json:"city"`
	State        string `json:"state"`
	PostalCode   string `json:"postal_code"`
}

type geocodeCacheEntry struct {
	items     []AddressSuggestion
	expiresAt time.Time
}

type geocodeProxy struct {
	suggestURL   string
	censusURL    string
	nominatimURL string
	client       *http.Client
	censusClient *http.Client
	mu           sync.Mutex
	cache        map[string]geocodeCacheEntry
}

func newGeocodeProxy() *geocodeProxy {
	return &geocodeProxy{
		suggestURL:   "https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/suggest",
		censusURL:    "https://geocoding.geo.census.gov/geocoder/locations/address",
		nominatimURL: "https://nominatim.openstreetmap.org/search",
		client:       &http.Client{Timeout: 6 * time.Second},
		censusClient: &http.Client{Timeout: 15 * time.Second},
		cache:        make(map[string]geocodeCacheEntry),
	}
}

type censusGeocodeResponse struct {
	Result struct {
		AddressMatches []struct {
			MatchedAddress string `json:"matchedAddress"`
			Coordinates    struct {
				X float64 `json:"x"` // longitude
				Y float64 `json:"y"` // latitude
			} `json:"coordinates"`
		} `json:"addressMatches"`
	} `json:"result"`
}

type nominatimSearchItem struct {
	Lat string `json:"lat"`
	Lon string `json:"lon"`
}

// resolveUSCoordinates uses the free, US Government public-domain Census Geocoder (with
// an OpenStreetMap Nominatim fallback for newer subdivisions) so property lat/lng can be
// legally persisted in PostgreSQL for offline on-demand "Near Me" sorting.
func (g *geocodeProxy) resolveUSCoordinates(ctx context.Context, line1, city, state, postal string) (lat, lng *float64, matched bool) {
	line1 = strings.TrimSpace(line1)
	city = strings.TrimSpace(city)
	state = normalizeState(state)
	postal = strings.TrimSpace(postal)
	if line1 == "" || city == "" || state == "" {
		return nil, nil, false
	}

	// 1. Primary: US Government Census Geocoder (public domain, covers US street ranges)
	if la, ln, ok := g.resolveViaCensus(ctx, line1, city, state, postal); ok {
		return la, ln, true
	}

	// 2. Fallback: OpenStreetMap Nominatim (helps for brand-new subdivisions not yet in TIGER/Line)
	if la, ln, ok := g.resolveViaNominatim(ctx, line1, city, state, postal); ok {
		return la, ln, true
	}

	return nil, nil, false
}

func (g *geocodeProxy) resolveViaCensus(ctx context.Context, line1, city, state, postal string) (lat, lng *float64, matched bool) {
	u, err := url.Parse(g.censusURL)
	if err != nil {
		return nil, nil, false
	}
	q := u.Query()
	q.Set("street", line1)
	q.Set("city", city)
	q.Set("state", state)
	if postal != "" {
		q.Set("zip", postal)
	}
	q.Set("benchmark", "Public_AR_Current")
	q.Set("format", "json")
	u.RawQuery = q.Encode()

	// Census Geocoder frequently takes 5-8s; allow up to 12s before falling back.
	cCtx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(cCtx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, nil, false
	}
	req.Header.Set("User-Agent", "TurfLedger/1.0 (+https://turf.peanutdevs.com)")

	resp, err := g.censusClient.Do(req)
	if err != nil {
		return nil, nil, false
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, nil, false
	}
	var parsed censusGeocodeResponse
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		return nil, nil, false
	}
	if len(parsed.Result.AddressMatches) == 0 {
		return nil, nil, false
	}
	coords := parsed.Result.AddressMatches[0].Coordinates
	la, ln := coords.Y, coords.X
	return &la, &ln, true
}

func (g *geocodeProxy) resolveViaNominatim(ctx context.Context, line1, city, state, postal string) (lat, lng *float64, matched bool) {
	if g.nominatimURL == "" {
		return nil, nil, false
	}
	u, err := url.Parse(g.nominatimURL)
	if err != nil {
		return nil, nil, false
	}
	q := u.Query()
	addr := strings.TrimSpace(fmt.Sprintf("%s, %s, %s %s, USA", line1, city, state, postal))
	q.Set("q", addr)
	q.Set("countrycodes", "us")
	q.Set("format", "json")
	q.Set("limit", "1")
	u.RawQuery = q.Encode()

	nCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(nCtx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, nil, false
	}
	req.Header.Set("User-Agent", "TurfLedger/1.0 (+https://turf.peanutdevs.com)")
	req.Header.Set("Accept", "application/json")

	resp, err := g.censusClient.Do(req)
	if err != nil {
		return nil, nil, false
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, nil, false
	}
	var items []nominatimSearchItem
	if err := json.NewDecoder(resp.Body).Decode(&items); err != nil || len(items) == 0 {
		return nil, nil, false
	}
	la, err1 := strconv.ParseFloat(items[0].Lat, 64)
	ln, err2 := strconv.ParseFloat(items[0].Lon, 64)
	if err1 != nil || err2 != nil {
		return nil, nil, false
	}
	return &la, &ln, true
}

// geocodePropertyAsync resolves and persists a property's GPS coordinates in the background
// so creating or updating a property never blocks the user for 5-7 seconds waiting on Census.
func (s *Server) geocodePropertyAsync(orgID, propID uuid.UUID, line1, city, state, postal string) {
	if s.cfg.Env == "test" {
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		lat, lng, ok := s.geocoder.resolveUSCoordinates(ctx, line1, city, state, postal)
		if !ok || lat == nil || lng == nil {
			s.logger.Debug("background property geocode found no match",
				slog.String("property_id", propID.String()),
				slog.String("address", line1+", "+city+", "+state))
			return
		}
		if err := s.queries.UpdatePropertyCoords(ctx, sqlc.UpdatePropertyCoordsParams{
			OrganizationID: orgID,
			ID:             propID,
			Lat:            lat,
			Lng:            lng,
		}); err != nil {
			s.logger.Warn("failed to save background geocoded coords", slog.Any("err", err))
		}
	}()
}

type backfillCoordsRequest struct {
	PropertyIDs []string `json:"property_ids"`
}

type coordPair struct {
	Lat float64 `json:"lat"`
	Lng float64 `json:"lng"`
}

// handleBackfillPropertyCoords resolves missing lat/lng coordinates for specific properties
// (e.g., today's stops when the user clicks "Near Me") or up to 20 un-geocoded properties in the org.
func (s *Server) handleBackfillPropertyCoords(w http.ResponseWriter, r *http.Request) {
	p, _ := PrincipalFromContext(r.Context())
	var req backfillCoordsRequest
	if r.Body != nil && r.ContentLength != 0 {
		if err := decodeJSON(w, r, &req, 32*1024); err != nil {
			writeError(w, http.StatusBadRequest, "invalid_json", err.Error())
			return
		}
	}

	type targetProp struct {
		ID           uuid.UUID
		AddressLine1 string
		City         string
		State        string
		PostalCode   string
	}
	var targets []targetProp

	if len(req.PropertyIDs) > 0 {
		seen := make(map[uuid.UUID]struct{}, len(req.PropertyIDs))
		for _, raw := range req.PropertyIDs {
			if len(targets) >= 20 {
				break
			}
			id, err := uuid.Parse(strings.TrimSpace(raw))
			if err != nil {
				continue
			}
			if _, dup := seen[id]; dup {
				continue
			}
			seen[id] = struct{}{}
			prop, err := s.queries.GetPropertyByID(r.Context(), sqlc.GetPropertyByIDParams{
				OrganizationID: p.OrganizationID,
				ID:             id,
			})
			if err != nil {
				continue
			}
			if prop.Lat != nil && prop.Lng != nil {
				continue
			}
			targets = append(targets, targetProp{
				ID:           prop.ID,
				AddressLine1: prop.AddressLine1,
				City:         prop.City,
				State:        prop.State,
				PostalCode:   prop.PostalCode,
			})
		}
	} else {
		rows, err := s.queries.ListPropertiesMissingCoords(r.Context(), sqlc.ListPropertiesMissingCoordsParams{
			OrganizationID: p.OrganizationID,
			Limit:          20,
		})
		if err != nil {
			writeError(w, http.StatusInternalServerError, "internal_error", "failed to load properties")
			return
		}
		for _, row := range rows {
			targets = append(targets, targetProp{
				ID:           row.ID,
				AddressLine1: row.AddressLine1,
				City:         row.City,
				State:        row.State,
				PostalCode:   row.PostalCode,
			})
		}
	}

	resolved := make(map[string]coordPair)
	var mu sync.Mutex
	var wg sync.WaitGroup
	sem := make(chan struct{}, 4)

	for _, t := range targets {
		wg.Add(1)
		go func(tp targetProp) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()

			lat, lng, ok := s.geocoder.resolveUSCoordinates(r.Context(), tp.AddressLine1, tp.City, tp.State, tp.PostalCode)
			if !ok || lat == nil || lng == nil {
				return
			}
			if err := s.queries.UpdatePropertyCoords(r.Context(), sqlc.UpdatePropertyCoordsParams{
				OrganizationID: p.OrganizationID,
				ID:             tp.ID,
				Lat:            lat,
				Lng:            lng,
			}); err != nil {
				s.logger.Warn("backfill coord update failed", slog.Any("err", err))
				return
			}
			mu.Lock()
			resolved[tp.ID.String()] = coordPair{Lat: *lat, Lng: *lng}
			mu.Unlock()
		}(t)
	}
	wg.Wait()

	writeJSON(w, http.StatusOK, map[string]any{
		"resolved":       resolved,
		"resolved_count": len(resolved),
		"attempted":      len(targets),
	})
}

type arcgisSuggestResponse struct {
	Suggestions []struct {
		Text         string `json:"text"`
		IsCollection bool   `json:"isCollection"`
	} `json:"suggestions"`
}

func (g *geocodeProxy) search(ctx context.Context, query string, lat, lng *float64) ([]AddressSuggestion, error) {
	trimmed := strings.TrimSpace(query)
	if len(trimmed) < 3 {
		return []AddressSuggestion{}, nil
	}

	// Bucket proximity to ~0.1 deg (~7 miles) so nearby typing shares cache cleanly.
	proxKey := "none"
	if lat != nil && lng != nil {
		proxKey = fmt.Sprintf("%.1f,%.1f", math.Round(*lat*10)/10, math.Round(*lng*10)/10)
	}
	cacheKey := strings.ToLower(trimmed) + "|" + proxKey

	g.mu.Lock()
	if entry, ok := g.cache[cacheKey]; ok && time.Now().Before(entry.expiresAt) {
		g.mu.Unlock()
		return entry.items, nil
	}
	g.mu.Unlock()

	u, err := url.Parse(g.suggestURL)
	if err != nil {
		return nil, err
	}
	q := u.Query()
	q.Set("text", trimmed)
	q.Set("countryCode", "USA")
	q.Set("category", "Address")
	q.Set("maxSuggestions", "6")
	q.Set("f", "json")
	if lat != nil && lng != nil {
		// ArcGIS expects location as "longitude,latitude"
		q.Set("location", fmt.Sprintf("%.5f,%.5f", *lng, *lat))
	}
	u.RawQuery = q.Encode()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "TurfLedger/1.0 (+https://turf.peanutdevs.com)")
	req.Header.Set("Accept", "application/json")

	resp, err := g.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("geocode upstream request: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("geocode upstream status %d", resp.StatusCode)
	}

	var parsed arcgisSuggestResponse
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		return nil, fmt.Errorf("decode geocode response: %w", err)
	}

	seen := make(map[string]struct{}, len(parsed.Suggestions))
	items := make([]AddressSuggestion, 0, len(parsed.Suggestions))
	for _, sug := range parsed.Suggestions {
		if sug.IsCollection {
			continue
		}
		item, ok := parseUSSuggestionText(sug.Text)
		if !ok {
			continue
		}
		dedup := strings.ToLower(item.Display)
		if _, exists := seen[dedup]; exists {
			continue
		}
		seen[dedup] = struct{}{}
		items = append(items, item)
	}

	g.mu.Lock()
	if len(g.cache) > 500 {
		g.cache = make(map[string]geocodeCacheEntry)
	}
	g.cache[cacheKey] = geocodeCacheEntry{
		items:     items,
		expiresAt: time.Now().Add(10 * time.Minute),
	}
	g.mu.Unlock()

	return items, nil
}

// parseUSSuggestionText parses ArcGIS US address suggestion strings such as:
//   - "303 SE Jayhawk Blvd, Bentonville, AR, 72712, USA"
//   - "1428 Cedar Ridge Dr, Austin, TX, USA"
func parseUSSuggestionText(text string) (AddressSuggestion, bool) {
	rawParts := strings.Split(text, ",")
	parts := make([]string, 0, len(rawParts))
	for _, p := range rawParts {
		if t := strings.TrimSpace(p); t != "" {
			parts = append(parts, t)
		}
	}
	// Strip trailing "USA" / "United States"
	if len(parts) > 0 {
		last := strings.ToUpper(parts[len(parts)-1])
		if last == "USA" || last == "UNITED STATES" || last == "US" {
			parts = parts[:len(parts)-1]
		}
	}
	if len(parts) < 3 {
		return AddressSuggestion{}, false
	}

	line1 := parts[0]
	var city, state, postal string
	if len(parts) >= 4 {
		// Street, City, ST, ZIP
		city = parts[1]
		state = normalizeState(parts[2])
		postal = parts[3]
	} else {
		// Street, City, ST (or "ST ZIP")
		city = parts[1]
		stateField := strings.Fields(parts[2])
		if len(stateField) >= 2 {
			state = normalizeState(stateField[0])
			postal = stateField[1]
		} else {
			state = normalizeState(parts[2])
		}
	}

	displayParts := []string{line1, city, strings.TrimSpace(state + " " + postal)}
	display := strings.Join(displayParts, ", ")
	return AddressSuggestion{
		Display:      display,
		AddressLine1: line1,
		City:         city,
		State:        state,
		PostalCode:   postal,
	}, true
}

func (s *Server) handleGeocodeSearch(w http.ResponseWriter, r *http.Request) {
	query := strings.TrimSpace(r.URL.Query().Get("q"))
	if len(query) < 3 {
		writeJSON(w, http.StatusOK, map[string]any{"items": []AddressSuggestion{}})
		return
	}
	if len(query) > 160 {
		query = query[:160]
	}

	var latPtr, lngPtr *float64
	if latStr, lngStr := r.URL.Query().Get("lat"), r.URL.Query().Get("lng"); latStr != "" && lngStr != "" {
		if lat, err1 := strconv.ParseFloat(latStr, 64); err1 == nil && lat >= -90 && lat <= 90 {
			if lng, err2 := strconv.ParseFloat(lngStr, 64); err2 == nil && lng >= -180 && lng <= 180 {
				latPtr = &lat
				lngPtr = &lng
			}
		}
	}

	items, err := s.geocoder.search(r.Context(), query, latPtr, lngPtr)
	if err != nil {
		s.logger.Warn("geocode autocomplete failed", slog.Any("err", err))
		writeJSON(w, http.StatusOK, map[string]any{"items": []AddressSuggestion{}})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

var usStateCodes = map[string]string{
	"alabama": "AL", "alaska": "AK", "arizona": "AZ", "arkansas": "AR",
	"california": "CA", "colorado": "CO", "connecticut": "CT", "delaware": "DE",
	"district of columbia": "DC", "florida": "FL", "georgia": "GA", "hawaii": "HI",
	"idaho": "ID", "illinois": "IL", "indiana": "IN", "iowa": "IA",
	"kansas": "KS", "kentucky": "KY", "louisiana": "LA", "maine": "ME",
	"maryland": "MD", "massachusetts": "MA", "michigan": "MI", "minnesota": "MN",
	"mississippi": "MS", "missouri": "MO", "montana": "MT", "nebraska": "NE",
	"nevada": "NV", "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM",
	"new york": "NY", "north carolina": "NC", "north dakota": "ND", "ohio": "OH",
	"oklahoma": "OK", "oregon": "OR", "pennsylvania": "PA", "rhode island": "RI",
	"south carolina": "SC", "south dakota": "SD", "tennessee": "TN", "texas": "TX",
	"utah": "UT", "vermont": "VT", "virginia": "VA", "washington": "WA",
	"west virginia": "WV", "wisconsin": "WI", "wyoming": "WY",
}

func normalizeState(raw string) string {
	s := strings.TrimSpace(raw)
	if code, ok := usStateCodes[strings.ToLower(s)]; ok {
		return code
	}
	return s
}
