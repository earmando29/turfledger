package httpapi

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestGeocodeProxyNormalizesAndCaches(t *testing.T) {
	hits := 0
	mockUpstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits++
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"features": [
				{
					"geometry": {"coordinates": [-97.7431, 30.2672]},
					"properties": {
						"housenumber": "1428",
						"street": "Cedar Ridge Dr",
						"city": "Austin",
						"state": "Texas",
						"postcode": "78745"
					}
				}
			]
		}`))
	}))
	defer mockUpstream.Close()

	gp := newGeocodeProxy()
	gp.baseURL = mockUpstream.URL

	items, err := gp.search(context.Background(), "1428 Cedar Ridge")
	if err != nil {
		t.Fatalf("search failed: %v", err)
	}
	if len(items) != 1 {
		t.Fatalf("expected 1 suggestion, got %d", len(items))
	}
	got := items[0]
	if got.AddressLine1 != "1428 Cedar Ridge Dr" || got.City != "Austin" || got.State != "TX" || got.PostalCode != "78745" {
		t.Fatalf("unexpected normalized suggestion: %+v", got)
	}
	if got.Lat != 30.2672 || got.Lng != -97.7431 {
		t.Fatalf("unexpected coordinates: lat=%v lng=%v", got.Lat, got.Lng)
	}

	// Second identical query should hit in-memory cache (upstream hits stays 1)
	if _, err := gp.search(context.Background(), "1428 cedar ridge"); err != nil {
		t.Fatalf("cached search failed: %v", err)
	}
	if hits != 1 {
		t.Fatalf("expected 1 upstream hit due to cache, got %d", hits)
	}
}
