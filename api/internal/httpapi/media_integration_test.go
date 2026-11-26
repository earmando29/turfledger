package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/peanutdevs/turfledger/api/internal/config"
	"github.com/peanutdevs/turfledger/api/internal/crypto"
	"github.com/peanutdevs/turfledger/api/internal/db"
	"github.com/peanutdevs/turfledger/api/internal/db/sqlc"
	"github.com/peanutdevs/turfledger/api/internal/storage"
)

func makeTinyPNG(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, color.RGBA{R: 20, G: 120, B: 60, A: 255})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("encode png: %v", err)
	}
	return buf.Bytes()
}

func TestMediaUploadPortfolioGuardrailAndIdempotency(t *testing.T) {
	dbURL := os.Getenv("TEST_DATABASE_URL")
	if dbURL == "" {
		t.Skip("set TEST_DATABASE_URL to run PostgreSQL integration tests")
	}

	ctx := context.Background()
	pool, err := db.Connect(ctx, dbURL)
	if err != nil {
		t.Fatalf("connect test db: %v", err)
	}
	defer pool.Close()
	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatalf("migrate test db: %v", err)
	}
	store, err := storage.NewLocalFSStore(t.TempDir())
	if err != nil {
		t.Fatalf("local store: %v", err)
	}
	cfg := config.Config{
		Env:        "test",
		EncKey:     make([]byte, 32),
		SessionTTL: time.Hour,
	}
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	srv := NewServer(cfg, pool, store, logger)
	q := sqlc.New(pool)

	createTenantToken := func(tag string) string {
		slug := "media-" + tag + "-" + uuid.NewString()[:8]
		org, err := q.CreateOrganization(ctx, sqlc.CreateOrganizationParams{
			Name:          "Media Org " + tag,
			Slug:          slug,
			Timezone:      "America/Chicago",
			DefaultTaxBps: 0,
			IsDemo:        false,
		})
		if err != nil {
			t.Fatalf("create org %s: %v", tag, err)
		}
		hash, _ := crypto.HashPassword("TestPass123!")
		user, err := q.CreateUser(ctx, sqlc.CreateUserParams{
			Email:        slug + "@example.com",
			PasswordHash: hash,
			FullName:     "Owner " + tag,
		})
		if err != nil {
			t.Fatalf("create user %s: %v", tag, err)
		}
		if _, err := q.CreateOrgMembership(ctx, sqlc.CreateOrgMembershipParams{
			OrganizationID: org.ID,
			UserID:         user.ID,
			Role:           sqlc.OrgRoleOwner,
		}); err != nil {
			t.Fatalf("create membership: %v", err)
		}
		raw, err := srv.createSessionTx(ctx, q, user.ID, org.ID, "go-test", "127.0.0.1")
		if err != nil {
			t.Fatalf("create session: %v", err)
		}
		return raw
	}

	doBearerJSON := func(token, method, path string, body any, extraHeaders map[string]string) *httptest.ResponseRecorder {
		var rBody io.Reader
		if body != nil {
			b, _ := json.Marshal(body)
			rBody = bytes.NewReader(b)
		}
		req := httptest.NewRequest(method, path, rBody)
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("X-Requested-With", "TurfLedger")
		if body != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		for k, v := range extraHeaders {
			req.Header.Set(k, v)
		}
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)
		return rec
	}

	tokenA := createTenantToken("a")
	tokenB := createTenantToken("b")

	// Create Client + Property + Ad-Hoc Job under Tenant A
	clientResp := doBearerJSON(tokenA, http.MethodPost, "/api/v1/clients", map[string]any{
		"full_name": "Elena Garcia",
	}, nil)
	if clientResp.Code != http.StatusCreated {
		t.Fatalf("create client: %d %s", clientResp.Code, clientResp.Body.String())
	}
	var clientObj struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(clientResp.Body.Bytes(), &clientObj)

	propResp := doBearerJSON(tokenA, http.MethodPost, "/api/v1/clients/"+clientObj.ID+"/properties", map[string]any{
		"label":              "Front Yard",
		"address_line1":      "100 Oak St",
		"city":               "Katy",
		"state":              "TX",
		"postal_code":        "77449",
		"default_rate_cents": 6500,
	}, nil)
	if propResp.Code != http.StatusCreated {
		t.Fatalf("create property: %d %s", propResp.Code, propResp.Body.String())
	}
	var propObj struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(propResp.Body.Bytes(), &propObj)

	jobResp := doBearerJSON(tokenA, http.MethodPost, "/api/v1/jobs", map[string]any{
		"property_id":    propObj.ID,
		"scheduled_date": "2026-11-26",
		"description":    "Standard Lawn Service",
		"price_cents":    6500,
	}, nil)
	if jobResp.Code != http.StatusCreated {
		t.Fatalf("create job: %d %s", jobResp.Code, jobResp.Body.String())
	}
	var jobObj struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(jobResp.Body.Bytes(), &jobObj)

	pngBytes := makeTinyPNG(t, 640, 480)
	uploadMedia := func(token string, fields map[string]string) *httptest.ResponseRecorder {
		var body bytes.Buffer
		mw := multipart.NewWriter(&body)
		for k, v := range fields {
			_ = mw.WriteField(k, v)
		}
		fw, _ := mw.CreateFormFile("file", "yard.png")
		_, _ = fw.Write(pngBytes)
		_ = mw.Close()

		req := httptest.NewRequest(http.MethodPost, "/api/v1/media", &body)
		req.Header.Set("Content-Type", mw.FormDataContentType())
		req.Header.Set("X-Requested-With", "TurfLedger")
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)
		return rec
	}

	// 1. Upload an "after" photo featured in portfolio
	afterRec := uploadMedia(tokenA, map[string]string{
		"job_id":                jobObj.ID,
		"category":              "after",
		"is_portfolio_featured": "true",
		"caption":               "Fresh stripes",
	})
	if afterRec.Code != http.StatusCreated {
		t.Fatalf("expected 201 for after photo, got %d: %s", afterRec.Code, afterRec.Body.String())
	}
	var afterMedia mediaAttachmentDTO
	_ = json.Unmarshal(afterRec.Body.Bytes(), &afterMedia)
	if len(afterMedia.SHA256Hex) != 64 || !afterMedia.IsPortfolioFeatured {
		t.Fatalf("unexpected media DTO: %+v", afterMedia)
	}

	// 2. Verify auth-gated & tenant-isolated streaming
	thumbA := doBearerJSON(tokenA, http.MethodGet, afterMedia.ThumbURL, nil, nil)
	if thumbA.Code != http.StatusOK || thumbA.Header().Get("Content-Type") != "image/jpeg" {
		t.Fatalf("expected 200 image/jpeg for tenant A, got %d %s", thumbA.Code, thumbA.Header().Get("Content-Type"))
	}
	thumbB := doBearerJSON(tokenB, http.MethodGet, afterMedia.ThumbURL, nil, nil)
	if thumbB.Code != http.StatusNotFound {
		t.Fatalf("expected 404 cross-tenant isolation for tenant B, got %d", thumbB.Code)
	}

	// 3. Portfolio guardrail: payment_proof MUST be rejected if is_portfolio_featured=true
	badRec := uploadMedia(tokenA, map[string]string{
		"job_id":                jobObj.ID,
		"category":              "payment_proof",
		"is_portfolio_featured": "true",
	})
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 guardrail for featured payment_proof, got %d: %s", badRec.Code, badRec.Body.String())
	}

	proofRec := uploadMedia(tokenA, map[string]string{
		"job_id":   jobObj.ID,
		"category": "payment_proof",
	})
	if proofRec.Code != http.StatusCreated {
		t.Fatalf("expected 201 for payment_proof, got %d: %s", proofRec.Code, proofRec.Body.String())
	}
	var proofMedia mediaAttachmentDTO
	_ = json.Unmarshal(proofRec.Body.Bytes(), &proofMedia)

	patchBad := doBearerJSON(tokenA, http.MethodPatch, "/api/v1/media/"+proofMedia.ID.String(), map[string]any{
		"is_portfolio_featured": true,
	}, nil)
	if patchBad.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 guardrail on PATCH payment_proof, got %d", patchBad.Code)
	}

	// 4. Portfolio gallery only returns the "after" photo
	portRec := doBearerJSON(tokenA, http.MethodGet, "/api/v1/portfolio", nil, nil)
	if portRec.Code != http.StatusOK {
		t.Fatalf("list portfolio: %d", portRec.Code)
	}
	var portResp struct {
		Items []mediaAttachmentDTO `json:"items"`
	}
	_ = json.Unmarshal(portRec.Body.Bytes(), &portResp)
	if len(portResp.Items) != 1 || portResp.Items[0].ID != afterMedia.ID {
		t.Fatalf("expected exactly 1 featured after photo, got %+v", portResp.Items)
	}

	// 5. IdempotencyMiddleware: replay exact payment twice with same X-Idempotency-Key -> only 1 payment created!
	idemKey := uuid.New().String()
	payBody := map[string]any{
		"job_id":         jobObj.ID,
		"mark_completed": true,
		"amount_cents":   6500,
		"method":         "cash",
	}
	hdr := map[string]string{"X-Idempotency-Key": idemKey}

	p1 := doBearerJSON(tokenA, http.MethodPost, "/api/v1/payments", payBody, hdr)
	if p1.Code != http.StatusCreated {
		t.Fatalf("first idempotent payment failed: %d %s", p1.Code, p1.Body.String())
	}
	p2 := doBearerJSON(tokenA, http.MethodPost, "/api/v1/payments", payBody, hdr)
	if p2.Code != http.StatusCreated || p2.Header().Get("X-Idempotency-Replayed") != "true" {
		t.Fatalf("expected replayed 201 with X-Idempotency-Replayed=true, got %d header=%q", p2.Code, p2.Header().Get("X-Idempotency-Replayed"))
	}
	var pay1, pay2 struct {
		Payment struct {
			ID string `json:"id"`
		} `json:"payment"`
	}
	_ = json.Unmarshal(p1.Body.Bytes(), &pay1)
	_ = json.Unmarshal(p2.Body.Bytes(), &pay2)
	if pay1.Payment.ID == "" || pay1.Payment.ID != pay2.Payment.ID {
		t.Fatalf("expected identical payment ID on replay, got %q vs %q", pay1.Payment.ID, pay2.Payment.ID)
	}

	// Reusing same key with different payload MUST return 409 Conflict
	conflict := doBearerJSON(tokenA, http.MethodPost, "/api/v1/payments", map[string]any{
		"job_id":       jobObj.ID,
		"amount_cents": 9999,
		"method":       "cash",
	}, hdr)
	if conflict.Code != http.StatusConflict {
		t.Fatalf("expected 409 idempotency conflict, got %d: %s", conflict.Code, conflict.Body.String())
	}
}
