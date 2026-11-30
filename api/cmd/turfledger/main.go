package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/peanutdevs/turfledger/api/internal/audit"
	"github.com/peanutdevs/turfledger/api/internal/config"
	"github.com/peanutdevs/turfledger/api/internal/crypto"
	"github.com/peanutdevs/turfledger/api/internal/db"
	"github.com/peanutdevs/turfledger/api/internal/db/sqlc"
	"github.com/peanutdevs/turfledger/api/internal/httpapi"
	"github.com/peanutdevs/turfledger/api/internal/storage"
	"github.com/peanutdevs/turfledger/api/internal/version"
)

func main() {
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "version", "--version", "-v":
			fmt.Println(version.Value)
			return
		case "healthcheck":
			os.Exit(runHealthcheck())
		case "reset-password":
			os.Exit(runResetPassword(os.Args[2:]))
		case "reset-demo":
			os.Exit(runResetDemo())
		}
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
	case "s3":
		objStore, err = storage.NewS3Store(storage.S3Config{
			Endpoint:        cfg.S3Endpoint,
			Region:          cfg.S3Region,
			Bucket:          cfg.S3Bucket,
			AccessKeyID:     cfg.S3AccessKeyID,
			SecretAccessKey: cfg.S3SecretAccessKey,
		})
		if err != nil {
			logger.Error("failed to initialize S3 storage", slog.Any("err", err))
			os.Exit(1)
		}
	default:
		logger.Error("unsupported STORAGE_DRIVER", slog.String("driver", cfg.StorageDriver))
		os.Exit(1)
	}

	apiSrv := httpapi.NewServer(cfg, pool, objStore, logger)
	apiSrv.StartDemoResetScheduler(ctx)

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           apiSrv,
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

// runResetPassword resets a user's password via CLI (safe for local dev or Docker exec on Proxmox),
// hashes it with Argon2id, revokes all active sessions, and writes an immutable audit entry.
func runResetPassword(args []string) int {
	fs := flag.NewFlagSet("reset-password", flag.ContinueOnError)
	email := fs.String("email", "", "Account email address to reset")
	password := fs.String("password", "", "New password (minimum 8 characters)")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	cleanEmail := strings.TrimSpace(*email)
	if cleanEmail == "" || len(*password) < 8 {
		fmt.Fprintln(os.Stderr, "Usage: turfledger reset-password --email <email> --password <min-8-chars>")
		return 2
	}

	cfg, err := config.Load()
	if err != nil {
		fmt.Fprintf(os.Stderr, "failed to load config: %v\n", err)
		return 1
	}

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	pool, err := db.Connect(ctx, cfg.DatabaseURL)
	if err != nil {
		fmt.Fprintf(os.Stderr, "failed to connect to PostgreSQL: %v\n", err)
		return 1
	}
	defer pool.Close()

	q := sqlc.New(pool)
	user, err := q.GetUserByEmail(ctx, cleanEmail)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			fmt.Fprintf(os.Stderr, "no account found with email %q\n", cleanEmail)
			return 1
		}
		fmt.Fprintf(os.Stderr, "failed to look up user: %v\n", err)
		return 1
	}

	hash, err := crypto.HashPassword(*password)
	if err != nil {
		fmt.Fprintf(os.Stderr, "failed to hash password: %v\n", err)
		return 1
	}

	tx, err := pool.Begin(ctx)
	if err != nil {
		fmt.Fprintf(os.Stderr, "failed to start transaction: %v\n", err)
		return 1
	}
	defer tx.Rollback(ctx)
	tq := q.WithTx(tx)

	if err := tq.UpdateUserPasswordHash(ctx, sqlc.UpdateUserPasswordHashParams{
		ID:           user.ID,
		PasswordHash: hash,
	}); err != nil {
		fmt.Fprintf(os.Stderr, "failed to update password: %v\n", err)
		return 1
	}
	if err := tq.RevokeAllUserSessions(ctx, user.ID); err != nil {
		fmt.Fprintf(os.Stderr, "failed to revoke sessions: %v\n", err)
		return 1
	}
	if mem, mErr := tq.GetPrimaryMembershipByUser(ctx, user.ID); mErr == nil {
		_ = audit.Record(ctx, tq, audit.Entry{
			OrganizationID: mem.OrganizationID,
			ActorUserID:    uuid.NullUUID{UUID: user.ID, Valid: true},
			ActorRole:      "system_cli",
			EntityType:     "user",
			EntityID:       user.ID,
			Action:         "user.password_reset_cli",
			After:          map[string]any{"email": user.Email, "sessions_revoked": true},
		})
	}
	if err := tx.Commit(ctx); err != nil {
		fmt.Fprintf(os.Stderr, "failed to commit password reset: %v\n", err)
		return 1
	}
	fmt.Printf("Password updated and active sessions revoked for %s\n", user.Email)
	return 0
}

// runResetDemo resets the isolated Portfolio Demo organization on demand via CLI.
func runResetDemo() int {
	logger := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	cfg, err := config.Load()
	if err != nil {
		fmt.Fprintf(os.Stderr, "failed to load config: %v\n", err)
		return 1
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()

	pool, err := db.Connect(ctx, cfg.DatabaseURL)
	if err != nil {
		fmt.Fprintf(os.Stderr, "failed to connect to PostgreSQL: %v\n", err)
		return 1
	}
	defer pool.Close()

	var objStore storage.ObjectStore
	switch cfg.StorageDriver {
	case "local":
		objStore, err = storage.NewLocalFSStore(cfg.StorageLocalDir)
	case "s3":
		objStore, err = storage.NewS3Store(storage.S3Config{
			Endpoint:        cfg.S3Endpoint,
			Region:          cfg.S3Region,
			Bucket:          cfg.S3Bucket,
			AccessKeyID:     cfg.S3AccessKeyID,
			SecretAccessKey: cfg.S3SecretAccessKey,
		})
	default:
		err = fmt.Errorf("unsupported STORAGE_DRIVER %q", cfg.StorageDriver)
	}
	if err != nil {
		fmt.Fprintf(os.Stderr, "failed to initialize storage: %v\n", err)
		return 1
	}

	srv := httpapi.NewServer(cfg, pool, objStore, logger)
	if err := srv.ResetDemoWorkspace(ctx); err != nil {
		fmt.Fprintf(os.Stderr, "demo reset failed: %v\n", err)
		return 1
	}
	fmt.Println("Portfolio demo workspace reset and re-seeded successfully.")
	return 0
}
