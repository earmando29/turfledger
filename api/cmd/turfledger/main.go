package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/peanutdevs/turfledger/api/internal/config"
	"github.com/peanutdevs/turfledger/api/internal/db"
	"github.com/peanutdevs/turfledger/api/internal/httpapi"
	"github.com/peanutdevs/turfledger/api/internal/storage"
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "healthcheck" {
		os.Exit(runHealthcheck())
	}

	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	slog.SetDefault(logger)

	cfg, err := config.Load()
	if err != nil {
		logger.Error("failed to load configuration", slog.Any("err", err))
		os.Exit(1)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	pool, err := db.Connect(ctx, cfg.DatabaseURL)
	if err != nil {
		logger.Error("failed to connect to PostgreSQL", slog.Any("err", err))
		os.Exit(1)
	}
	defer pool.Close()

	if err := db.Migrate(ctx, pool); err != nil {
		logger.Error("failed to run database migrations", slog.Any("err", err))
		os.Exit(1)
	}
	logger.Info("database migrations up to date")

	var objStore storage.ObjectStore
	switch cfg.StorageDriver {
	case "local":
		objStore, err = storage.NewLocalFSStore(cfg.StorageLocalDir)
		if err != nil {
			logger.Error("failed to initialize local storage", slog.Any("err", err))
			os.Exit(1)
		}
	default:
		logger.Error("unsupported STORAGE_DRIVER", slog.String("driver", cfg.StorageDriver))
		os.Exit(1)
	}

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           httpapi.NewServer(cfg, pool, objStore, logger),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      60 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	errCh := make(chan error, 1)
	go func() {
		logger.Info("TurfLedger server listening",
			slog.String("addr", srv.Addr),
			slog.String("env", cfg.Env),
			slog.Bool("demo_mode", cfg.DemoModeEnabled),
		)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
	}()

	select {
	case <-ctx.Done():
		logger.Info("shutting down TurfLedger gracefully")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := srv.Shutdown(shutdownCtx); err != nil {
			logger.Error("graceful shutdown error", slog.Any("err", err))
			os.Exit(1)
		}
	case err := <-errCh:
		logger.Error("server crashed", slog.Any("err", err))
		os.Exit(1)
	}
}

// runHealthcheck is invoked inside distroless Docker containers (no curl/wget needed).
func runHealthcheck() int {
	port := os.Getenv("APP_PORT")
	if port == "" {
		port = "8080"
	}
	client := &http.Client{Timeout: 3 * time.Second}
	resp, err := client.Get(fmt.Sprintf("http://127.0.0.1:%s/api/v1/healthz", port))
	if err != nil {
		fmt.Fprintf(os.Stderr, "healthcheck failed: %v\n", err)
		return 1
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		fmt.Fprintf(os.Stderr, "healthcheck returned %d\n", resp.StatusCode)
		return 1
	}
	return 0
}
