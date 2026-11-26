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
	suggestURL string
	censusURL  string
	client     *http.Client
	mu         sync.Mutex
	cache      map[string]geocodeCacheEntry
}

func newGeocodeProxy() *geocodeProxy {
	return &geocodeProxy{
		suggestURL: "https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/suggest",
		censusURL:  "https://geocoding.geo.census.gov/geocoder/locations/address",
		client:     &http.Client{Timeout: 5 * time.Second},
		cache:      make(map[string]geocodeCacheEntry),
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

// resolveUSCoordinates uses the free, US Government public-domain Census Geocoder so
// property lat/lng can be legally persisted in PostgreSQL for offline on-demand "Near Me" sorting.
func (g *geocodeProxy) resolveUSCoordinates(ctx context.Context, line1, city, state, postal string) (lat, lng *float64, matched bool) {
	if strings.TrimSpace(line1) == "" || strings.TrimSpace(city) == "" || strings.TrimSpace(state) == "" {
		return nil, nil, false
	}
	u, err := url.Parse(g.censusURL)
	if err != nil {
		return nil, nil, false
	}
	q := u.Query()
	q.Set("street", strings.TrimSpace(line1))
	q.Set("city", strings.TrimSpace(city))
	q.Set("state", normalizeState(state))
	if z := strings.TrimSpace(postal); z != "" {
		q.Set("zip", z)
	}
	q.Set("benchmark", "Public_AR_Current")
	q.Set("format", "json")
	u.RawQuery = q.Encode()

	cCtx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(cCtx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, nil, false
	}
	req.Header.Set("User-Agent", "TurfLedger/1.0 (+https://turf.peanutdevs.com)")

	resp, err := g.client.Do(req)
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
