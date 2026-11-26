package httpapi

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/peanutdevs/turfledger/api/internal/db/sqlc"
)

const idempotencyHeader = "X-Idempotency-Key"

type responseCaptureWriter struct {
	http.ResponseWriter
	status int
	body   bytes.Buffer
}

func (w *responseCaptureWriter) WriteHeader(code int) {
	w.status = code
	w.ResponseWriter.WriteHeader(code)
}

func (w *responseCaptureWriter) Write(b []byte) (int, error) {
	if w.status == 0 {
		w.status = http.StatusOK
	}
	w.body.Write(b)
	return w.ResponseWriter.Write(b)
}

// IdempotencyMiddleware enforces safe replay for offline outbox mutations carrying X-Idempotency-Key.
// Re-sending the same UUID + payload returns the original cached JSON response without double-applying
// job completions or payments; reusing a UUID with a different payload returns 409 Conflict.
func (s *Server) IdempotencyMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rawKey := strings.TrimSpace(r.Header.Get(idempotencyHeader))
		if rawKey == "" || (r.Method != http.MethodPost && r.Method != http.MethodPatch && r.Method != http.MethodPut) {
			next.ServeHTTP(w, r)
			return
		}
		// Multipart uploads are large binary payloads; skip JSON body buffering for them.
		if strings.HasPrefix(strings.ToLower(r.Header.Get("Content-Type")), "multipart/") {
			next.ServeHTTP(w, r)
			return
		}

		p, ok := PrincipalFromContext(r.Context())
		if !ok {
			next.ServeHTTP(w, r)
			return
		}

		keyUUID, err := uuid.Parse(rawKey)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid_idempotency_key", "X-Idempotency-Key must be a valid UUID")
			return
		}

		var bodyBytes []byte
		if r.Body != nil {
			bodyBytes, err = io.ReadAll(io.LimitReader(r.Body, 2*1024*1024))
			if err != nil {
				writeError(w, http.StatusBadRequest, "read_error", "failed to read request body")
				return
			}
			r.Body = io.NopCloser(bytes.NewReader(bodyBytes))
		}

		h := sha256.New()
		h.Write([]byte(r.Method))
		h.Write([]byte("\n"))
		h.Write([]byte(r.URL.RequestURI()))
		h.Write([]byte("\n"))
		h.Write(bodyBytes)
		reqHash := hex.EncodeToString(h.Sum(nil))

		existing, err := s.queries.GetIdempotencyKey(r.Context(), sqlc.GetIdempotencyKeyParams{
			OrganizationID: p.OrganizationID,
			UserID:         p.UserID,
			Key:            keyUUID,
		})
		if err == nil {
			if existing.RequestHash != reqHash {
				writeError(w, http.StatusConflict, "idempotency_conflict", "idempotency key was already used with a different request payload")
				return
			}
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("X-Idempotency-Replayed", "true")
			w.WriteHeader(int(existing.StatusCode))
			_, _ = w.Write(existing.ResponseBody)
			return
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			s.logger.Warn("idempotency lookup failed", slog.Any("err", err))
			next.ServeHTTP(w, r)
			return
		}

		cw := &responseCaptureWriter{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(cw, r)

		// Cache deterministic 2xx/4xx JSON responses (never 5xx so transient server errors can retry).
		if cw.status >= 200 && cw.status < 500 && json.Valid(cw.body.Bytes()) {
			if saveErr := s.queries.SaveIdempotencyKey(r.Context(), sqlc.SaveIdempotencyKeyParams{
				OrganizationID: p.OrganizationID,
				UserID:         p.UserID,
				Key:            keyUUID,
				RequestHash:    reqHash,
				StatusCode:     int32(cw.status),
				ResponseBody:   cw.body.Bytes(),
			}); saveErr != nil {
				s.logger.Warn("failed to save idempotency key", slog.Any("err", saveErr))
			}
		}
	})
}
