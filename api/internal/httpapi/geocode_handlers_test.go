package httpapi

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestGeocodeProxyNormalizesProximityAndCaches(t *testing.T) {
	hits := 0
	var gotLocation, gotCountry string
	mockUpstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits++
		gotLocation = r.URL.Query().Get("location")
		gotCountry = r.URL.Query().Get("countryCode")
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"suggestions": [
				{"text": "303 SE Jayhawk Blvd, Bentonville, AR, 72712, USA", "isCollection": false},
				{"text": "303 SE Jay St, Washington, AR, 71862, USA", "isCollection": false}
			]
		}`))
	}))
	defer mockUpstream.Close()

	gp := newGeocodeProxy()
	gp.suggestURL = mockUpstream.URL

	lat, lng := 36.3729, -94.2088
	items, err := gp.search(context.Background(), "303 se jay", &lat, &lng)
	if err != nil {
		t.Fatalf("search failed: %v", err)
	}
	if gotCountry != "USA" {
		t.Fatalf("expected countryCode=USA, got %q", gotCountry)
	}
	if gotLocation != "-94.20880,36.37290" {
		t.Fatalf("expected lng,lat proximity bias, got %q", gotLocation)
	}
	if len(items) != 2 {
		t.Fatalf("expected 2 suggestions, got %d", len(items))
	}
	got := items[0]
	if got.AddressLine1 != "303 SE Jayhawk Blvd" || got.City != "Bentonville" || got.State != "AR" || got.PostalCode != "72712" {
		t.Fatalf("unexpected normalized suggestion: %+v", got)
	}

	// Second query in same proximity cell hits cache
	if _, err := gp.search(context.Background(), "303 SE JAY", &lat, &lng); err != nil {
		t.Fatalf("cached search failed: %v", err)
	}
	if hits != 1 {
		t.Fatalf("expected 1 upstream hit due to cache, got %d", hits)
	}
}
