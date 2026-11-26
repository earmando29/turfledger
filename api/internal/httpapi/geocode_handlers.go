package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

// AddressSuggestion is a normalized autocomplete suggestion returned to the frontend.
type AddressSuggestion struct {
	Display      string  `json:"display"`
	AddressLine1 string  `json:"address_line1"`
	City         string  `json:"city"`
	State        string  `json:"state"`
	PostalCode   string  `json:"postal_code"`
	Lat          float64 `json:"lat"`
	Lng          float64 `json:"lng"`
}

type geocodeCacheEntry struct {
	items     []AddressSuggestion
	expiresAt time.Time
}

type geocodeProxy struct {
	baseURL string
	client  *http.Client
	mu      sync.Mutex
	cache   map[string]geocodeCacheEntry
}

func newGeocodeProxy() *geocodeProxy {
	return &geocodeProxy{
		baseURL: "https://photon.komoot.io/api/",
		client:  &http.Client{Timeout: 5 * time.Second},
		cache:   make(map[string]geocodeCacheEntry),
	}
}

type photonResponse struct {
	Features []struct {
		Geometry struct {
			Coordinates []float64 `json:"coordinates"` // [lng, lat]
		} `json:"geometry"`
		Properties struct {
			Name        string `json:"name"`
			HouseNumber string `json:"housenumber"`
			Street      string `json:"street"`
			City        string `json:"city"`
			Town        string `json:"town"`
			Village     string `json:"village"`
			Locality    string `json:"locality"`
			State       string `json:"state"`
			Postcode    string `json:"postcode"`
			CountryCode string `json:"countrycode"`
		} `json:"properties"`
	} `json:"features"`
}

func (g *geocodeProxy) search(ctx context.Context, query string) ([]AddressSuggestion, error) {
	key := strings.ToLower(strings.TrimSpace(query))
	if len(key) < 3 {
		return []AddressSuggestion{}, nil
	}

	g.mu.Lock()
	if entry, ok := g.cache[key]; ok && time.Now().Before(entry.expiresAt) {
		g.mu.Unlock()
		return entry.items, nil
	}
	g.mu.Unlock()

	u, err := url.Parse(g.baseURL)
	if err != nil {
		return nil, err
	}
	q := u.Query()
	q.Set("q", query)
	q.Set("limit", "6")
	q.Set("lang", "en")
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

	var parsed photonResponse
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		return nil, fmt.Errorf("decode geocode response: %w", err)
	}

	seen := make(map[string]struct{}, len(parsed.Features))
	items := make([]AddressSuggestion, 0, len(parsed.Features))
	for _, f := range parsed.Features {
		p := f.Properties
		var line1 string
		switch {
		case p.HouseNumber != "" && p.Street != "":
			line1 = strings.TrimSpace(p.HouseNumber + " " + p.Street)
		case p.Street != "":
			line1 = strings.TrimSpace(p.Street)
		case p.Name != "":
			line1 = strings.TrimSpace(p.Name)
		default:
			continue
		}

		city := firstNonEmpty(p.City, p.Town, p.Village, p.Locality)
		state := normalizeState(p.State)
		postal := strings.TrimSpace(p.Postcode)

		parts := []string{line1}
		if city != "" {
			parts = append(parts, city)
		}
		stateZip := strings.TrimSpace(strings.TrimSpace(state + " " + postal))
		if stateZip != "" {
			parts = append(parts, stateZip)
		}
		display := strings.Join(parts, ", ")

		if _, dup := seen[strings.ToLower(display)]; dup {
			continue
		}
		seen[strings.ToLower(display)] = struct{}{}

		var lat, lng float64
		if len(f.Geometry.Coordinates) >= 2 {
			lng = f.Geometry.Coordinates[0]
			lat = f.Geometry.Coordinates[1]
		}

		items = append(items, AddressSuggestion{
			Display:      display,
			AddressLine1: line1,
			City:         city,
			State:        state,
			PostalCode:   postal,
			Lat:          lat,
			Lng:          lng,
		})
	}

	g.mu.Lock()
	if len(g.cache) > 500 {
		g.cache = make(map[string]geocodeCacheEntry)
	}
	g.cache[key] = geocodeCacheEntry{
		items:     items,
		expiresAt: time.Now().Add(10 * time.Minute),
	}
	g.mu.Unlock()

	return items, nil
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

	items, err := s.geocoder.search(r.Context(), query)
	if err != nil {
		s.logger.Warn("geocode autocomplete failed", slog.Any("err", err))
		// Degrade gracefully so typing never breaks the form when upstream/network is slow.
		writeJSON(w, http.StatusOK, map[string]any{"items": []AddressSuggestion{}})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if t := strings.TrimSpace(v); t != "" {
			return t
		}
	}
	return ""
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
