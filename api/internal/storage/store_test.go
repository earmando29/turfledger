package storage

import (
	"bytes"
	"context"
	"io"
	"testing"
)

func TestLocalFSStoreRoundTripAndSecurity(t *testing.T) {
	ctx := context.Background()
	store, err := NewLocalFSStore(t.TempDir())
	if err != nil {
		t.Fatalf("NewLocalFSStore failed: %v", err)
	}

	payload := []byte("fake-webp-bytes")
	n, err := store.Put(ctx, "org-1/jobs/photo-1.webp", bytes.NewReader(payload))
	if err != nil {
		t.Fatalf("Put failed: %v", err)
	}
	if n != int64(len(payload)) {
		t.Fatalf("got %d bytes, want %d", n, len(payload))
	}

	rc, err := store.Open(ctx, "org-1/jobs/photo-1.webp")
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	got, err := io.ReadAll(rc)
	_ = rc.Close()
	if err != nil {
		t.Fatalf("ReadAll failed: %v", err)
	}
	if !bytes.Equal(got, payload) {
		t.Fatalf("payload mismatch: got %q want %q", got, payload)
	}

	if err := store.Delete(ctx, "org-1/jobs/photo-1.webp"); err != nil {
		t.Fatalf("Delete failed: %v", err)
	}
	// Idempotent delete
	if err := store.Delete(ctx, "org-1/jobs/photo-1.webp"); err != nil {
		t.Fatalf("second Delete failed: %v", err)
	}

	// Path traversal attempts must be rejected
	for _, bad := range []string{"../escape.txt", "/etc/passwd", "a/../../escape.txt", ""} {
		if _, err := store.Put(ctx, bad, bytes.NewReader(payload)); err == nil {
			t.Fatalf("expected error for bad key %q", bad)
		}
	}
}
