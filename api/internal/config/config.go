package config

import (
	"encoding/hex"
	"fmt"
	"net/url"
	"os"
	"strings"
	"time"
)

// Config holds all runtime settings loaded from environment variables or Docker secrets.
type Config struct {
	Env              string
	Port             string
	PublicURL        string
	DatabaseURL      string
	EncKey           []byte
	StorageDriver    string
	StorageLocalDir  string
	S3Endpoint       string
	S3Region         string
	S3Bucket         string
	S3AccessKeyID    string
	S3SecretAccessKey string
	DemoModeEnabled  bool
	DemoResetCron    string
	SessionTTL       time.Duration
	TrustedProxies   bool
}

// Load parses configuration from environment variables and optional *_FILE Docker secret paths.
func Load() (Config, error) {
	cfg := Config{
		Env:             envOrDefault("APP_ENV", "development"),
		Port:            envOrDefault("APP_PORT", "8080"),
		PublicURL:       strings.TrimRight(envOrDefault("APP_PUBLIC_URL", "http://localhost:5173"), "/"),
		StorageDriver:     envOrDefault("STORAGE_DRIVER", "local"),
		StorageLocalDir:   envOrDefault("STORAGE_LOCAL_DIR", "./data/media"),
		S3Endpoint:        envOrDefault("S3_ENDPOINT", ""),
		S3Region:          envOrDefault("S3_REGION", "auto"),
		S3Bucket:          envOrDefault("S3_BUCKET", ""),
		S3AccessKeyID:     envOrDefault("S3_ACCESS_KEY_ID", ""),
		S3SecretAccessKey: envOrDefault("S3_SECRET_ACCESS_KEY", ""),
		DemoModeEnabled:   strings.EqualFold(envOrDefault("DEMO_MODE_ENABLED", "true"), "true"),
		DemoResetCron:   envOrDefault("DEMO_RESET_CRON", "0 3 * * *"),
		SessionTTL:      30 * 24 * time.Hour,
		TrustedProxies:  strings.EqualFold(envOrDefault("TRUST_PROXY_HEADERS", "true"), "true"),
	}

	// Database URL: prefer explicit DATABASE_URL, otherwise compose from DB_* + DB_PASSWORD_FILE.
	if dbURL := strings.TrimSpace(os.Getenv("DATABASE_URL")); dbURL != "" {
		cfg.DatabaseURL = dbURL
	} else {
		host := envOrDefault("DB_HOST", "localhost")
		port := envOrDefault("DB_PORT", "5432")
		name := envOrDefault("DB_NAME", "turfledger")
		user := envOrDefault("DB_USER", "turfledger")
		sslMode := envOrDefault("DB_SSLMODE", "disable")
		pass, err := secretOrEnv("DB_PASSWORD", "DB_PASSWORD_FILE")
		if err != nil {
			return Config{}, fmt.Errorf("load db password: %w", err)
		}
		if pass == "" {
			return Config{}, fmt.Errorf("DATABASE_URL or DB_PASSWORD/DB_PASSWORD_FILE is required")
		}
		u := &url.URL{
			Scheme:   "postgres",
			User:     url.UserPassword(user, pass),
			Host:     fmt.Sprintf("%s:%s", host, port),
			Path:     "/" + name,
			RawQuery: "sslmode=" + url.QueryEscape(sslMode),
		}
		cfg.DatabaseURL = u.String()
	}

	// 32-byte AES-256 encryption key (hex-encoded) for TOTP secrets at rest.
	encHex, err := secretOrEnv("APP_ENC_KEY", "APP_ENC_KEY_FILE")
	if err != nil {
		return Config{}, fmt.Errorf("load APP_ENC_KEY: %w", err)
	}
	if encHex == "" {
		if cfg.IsProd() {
			return Config{}, fmt.Errorf("APP_ENC_KEY or APP_ENC_KEY_FILE is required in production")
		}
		// Deterministic dev-only fallback so `go run` works out of the box locally.
		encHex = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
	}
	keyBytes, err := hex.DecodeString(strings.TrimSpace(encHex))
	if err != nil || len(keyBytes) != 32 {
		return Config{}, fmt.Errorf("APP_ENC_KEY must be 64 hex characters (32 bytes)")
	}
	cfg.EncKey = keyBytes

	return cfg, nil
}

// IsProd returns true when APP_ENV is "production".
func (c Config) IsProd() bool {
	return strings.EqualFold(c.Env, "production")
}

func envOrDefault(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func secretOrEnv(envKey, fileEnvKey string) (string, error) {
	if p := strings.TrimSpace(os.Getenv(fileEnvKey)); p != "" {
		b, err := os.ReadFile(p)
		if err != nil {
			return "", fmt.Errorf("read secret file %s: %w", fileEnvKey, err)
		}
		return strings.TrimSpace(string(b)), nil
	}
	return strings.TrimSpace(os.Getenv(envKey)), nil
}
