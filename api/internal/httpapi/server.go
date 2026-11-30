package httpapi

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/peanutdevs/turfledger/api/internal/config"
	"github.com/peanutdevs/turfledger/api/internal/db/sqlc"
	"github.com/peanutdevs/turfledger/api/internal/storage"
	"github.com/peanutdevs/turfledger/api/internal/version"
	"github.com/peanutdevs/turfledger/api/internal/webembed"
	"golang.org/x/time/rate"
)

// Server wires HTTP routes, middleware, database access, and object storage.
type Server struct {
	cfg         config.Config
	pool        *pgxpool.Pool
	queries     *sqlc.Queries
	store       storage.ObjectStore
	logger      *slog.Logger
	authLimiter *ipRateLimiter
	geocoder    *geocodeProxy
	router      chi.Router
}

// NewServer constructs the configured HTTP router (API + embedded Vite PWA).
func NewServer(cfg config.Config, pool *pgxpool.Pool, store storage.ObjectStore, logger *slog.Logger) *Server {
	s := &Server{
		cfg:         cfg,
		pool:        pool,
		queries:     sqlc.New(pool),
		store:       store,
		logger:      logger,
		authLimiter: newIPRateLimiter(rate.Every(6*time.Second), 8), // ~10 req/min burst 8
		geocoder:    newGeocodeProxy(),
	}
	s.routes()
	return s
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.router.ServeHTTP(w, r)
}

func (s *Server) routes() {
	r := chi.NewRouter()

	r.Use(middleware.RequestID)
	r.Use(middleware.Recoverer)
	r.Use(SecurityHeaders(s.cfg.IsProd()))
	r.Use(s.requestLogger)

	// API v1
	r.Route("/api/v1", func(api chi.Router) {
		api.Use(middleware.Timeout(30 * time.Second))

		// Public healthcheck for Docker/Cloudflare probes
		api.Get("/healthz", s.handleHealthz)

		// Public auth endpoints (CSRF + rate limited on mutations)
		api.Get("/auth/status", s.handleAuthStatus)
		api.Group(func(pub chi.Router) {
			pub.Use(RequireCSRF)
			pub.Use(s.RateLimitAuth)
			pub.Post("/auth/bootstrap", s.handleBootstrap)
			pub.Post("/auth/login", s.handleLogin)
			pub.Post("/auth/demo", s.handleDemoLogin)
		})

		// Authenticated endpoints
		api.Group(func(priv chi.Router) {
			priv.Use(s.RequireAuth)
			priv.Use(RequireCSRF)

			priv.Get("/auth/me", s.handleMe)
			priv.Post("/auth/logout", s.handleLogout)
			priv.Post("/auth/password", s.handleChangePassword)
			priv.Post("/auth/totp/setup", s.handleTOTPSetup)
			priv.Post("/auth/totp/confirm", s.handleTOTPConfirm)
			priv.Post("/auth/totp/disable", s.handleTOTPDisable)

			// Owner/Admin CRM, Properties, Service Catalog & Audit
			priv.Group(func(owner chi.Router) {
				owner.Use(RequireRoles(sqlc.OrgRoleOwner, sqlc.OrgRoleAdmin))
				owner.Use(s.IdempotencyMiddleware)

				owner.Get("/audit-logs", s.handleListRecentAuditLogs)

				// Clients & Multi-Property CRM
				owner.Get("/clients", s.handleListClients)
				owner.Post("/clients", s.handleCreateClient)
				owner.Get("/clients/{id}", s.handleGetClient)
				owner.Patch("/clients/{id}", s.handleUpdateClient)
				owner.Post("/clients/{id}/archive", s.handleArchiveClient)

				owner.Get("/properties/active", s.handleListActiveProperties)
				owner.Get("/properties/{id}", s.handleGetProperty)
				owner.Post("/clients/{id}/properties", s.handleCreateProperty)
				owner.Patch("/properties/{id}", s.handleUpdateProperty)
				owner.Post("/properties/{id}/archive", s.handleArchiveProperty)

				// Recurring Schedules, Jobs & Today's Route
				owner.Get("/schedules", s.handleListSchedules)
				owner.Post("/schedules", s.handleCreateSchedule)
				owner.Patch("/schedules/{id}", s.handleUpdateSchedule)

				owner.Get("/jobs", s.handleListJobs)
				owner.Post("/jobs", s.handleCreateAdHocJob)
				owner.Get("/jobs/{id}", s.handleGetJob)
				owner.Post("/jobs/{id}/status", s.handleUpdateJobStatus)
				owner.Post("/jobs/{id}/reschedule", s.handleRescheduleJob)
				owner.Post("/jobs/{id}/line-items", s.handleAddJobLineItem)
				owner.Delete("/jobs/{id}/line-items/{itemId}", s.handleDeleteJobLineItem)

				owner.Post("/routes/reorder", s.handleReorderRoute)
				owner.Post("/routes/rain-push", s.handleRainPush)
				owner.Get("/routes/rain-pushes", s.handleListActiveRainPushes)
				owner.Post("/routes/rain-push/{id}/revert", s.handleRevertRainPush)

				// Client Ledger & Void-Only Payments
				owner.Get("/ledger/dashboard", s.handleLedgerDashboard)
				owner.Get("/clients/{id}/ledger", s.handleGetClientLedger)
				owner.Post("/payments", s.handleRecordPayment)
				owner.Post("/payments/{id}/void", s.handleVoidPayment)

				// CSV Bulk Import & Resolution Queue
				owner.Get("/import/csv/template", s.handleCSVTemplate)
				owner.Post("/import/csv", s.handleCSVImport)
				owner.Get("/import/resolutions", s.handleListImportResolutions)
				owner.Post("/import/resolutions/{id}/resolve", s.handleResolveImportItem)
				owner.Post("/import/resolutions/{id}/dismiss", s.handleDismissImportItem)

				// Per-Org Versioned JSON Backup & Restore
				owner.Get("/backup/export", s.handleBackupExport)
				owner.Post("/backup/import", s.handleBackupImport)

				// Service Catalog (add-on presets)
				owner.Get("/catalog", s.handleListCatalog)
				owner.Post("/catalog", s.handleCreateCatalogItem)
				owner.Patch("/catalog/{id}", s.handleUpdateCatalogItem)
				owner.Delete("/catalog/{id}", s.handleDeactivateCatalogItem)

				// Media Proof Uploads & Portfolio Gallery
				owner.Post("/media", s.handleUploadMedia)
				owner.Get("/media/{id}/file", s.handleStreamMediaFile)
				owner.Patch("/media/{id}", s.handleUpdateMedia)
				owner.Delete("/media/{id}", s.handleDeleteMedia)
				owner.Get("/jobs/{id}/media", s.handleListJobMedia)
				owner.Get("/payments/{id}/media", s.handleListPaymentMedia)
				owner.Get("/portfolio", s.handleListPortfolio)

				// Address autocomplete (ArcGIS US Suggest) & GPS coordinate backfill (US Census + OSM fallback)
				owner.Get("/geocode/search", s.handleGeocodeSearch)
				owner.Post("/geocode/backfill", s.handleBackfillPropertyCoords)
			})
		})
	})

	// Serve embedded Vite PWA for all non-API routes
	r.Handle("/*", webembed.Handler())

	s.router = r
}

func (s *Server) handleHealthz(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if err := s.pool.Ping(ctx); err != nil {
		s.logger.Error("healthcheck db ping failed", slog.Any("err", err))
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{
			"status": "degraded",
			"db":     "unreachable",
		})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{
		"status":  "ok",
		"db":      "ok",
		"version": version.Value,
	})
}

func (s *Server) requestLogger(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		ww := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
		next.ServeHTTP(ww, r)
		s.logger.Info("http_request",
			slog.String("method", r.Method),
			slog.String("path", r.URL.Path),
			slog.Int("status", ww.Status()),
			slog.Int64("duration_ms", time.Since(start).Milliseconds()),
			slog.String("ip", ClientIP(r, s.cfg.TrustedProxies)),
		)
	})
}
