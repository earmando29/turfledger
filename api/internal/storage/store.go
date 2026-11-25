package storage

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// ObjectStore abstracts media binary persistence so the app runs with zero extra RAM
// on a local Docker volume (LocalFSStore) and flips to Cloudflare R2 / S3 via env vars.
type ObjectStore interface {
	Put(ctx context.Context, key string, r io.Reader) (int64, error)
	Open(ctx context.Context, key string) (io.ReadCloser, error)
	Delete(ctx context.Context, key string) error
}

// LocalFSStore persists objects atomically under a fixed root directory.
type LocalFSStore struct {
	root string
}

// NewLocalFSStore creates the root directory if needed and returns a path-safe store.
func NewLocalFSStore(root string) (*LocalFSStore, error) {
	absRoot, err := filepath.Abs(root)
	if err != nil {
		return nil, fmt.Errorf("resolve storage root: %w", err)
	}
	if err := os.MkdirAll(absRoot, 0o750); err != nil {
		return nil, fmt.Errorf("create storage root: %w", err)
	}
	return &LocalFSStore{root: absRoot}, nil
}

func (s *LocalFSStore) resolveKey(key string) (string, error) {
	if key == "" || strings.HasPrefix(key, "/") || strings.Contains(key, "\\") {
		return "", errors.New("invalid storage key")
	}
	clean := filepath.Clean(key)
	if clean == "." || strings.HasPrefix(clean, "..") {
		return "", errors.New("path traversal rejected")
	}
	full := filepath.Join(s.root, clean)
	rel, err := filepath.Rel(s.root, full)
	if err != nil || strings.HasPrefix(rel, "..") {
		return "", errors.New("resolved path escapes storage root")
	}
	return full, nil
}

// Put writes the stream atomically via a temporary sibling file and rename.
func (s *LocalFSStore) Put(_ context.Context, key string, r io.Reader) (int64, error) {
	target, err := s.resolveKey(key)
	if err != nil {
		return 0, err
	}
	dir := filepath.Dir(target)
	if err := os.MkdirAll(dir, 0o750); err != nil {
		return 0, fmt.Errorf("create object dir: %w", err)
	}

	tmp, err := os.CreateTemp(dir, ".upload-*")
	if err != nil {
		return 0, fmt.Errorf("create temp file: %w", err)
	}
	tmpName := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpName)
		}
	}()

	n, err := io.Copy(tmp, r)
	if err != nil {
		_ = tmp.Close()
		return 0, fmt.Errorf("write object: %w", err)
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return 0, fmt.Errorf("sync object: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return 0, fmt.Errorf("close temp file: %w", err)
	}
	if err := os.Chmod(tmpName, 0o640); err != nil {
		return 0, fmt.Errorf("chmod object: %w", err)
	}
	if err := os.Rename(tmpName, target); err != nil {
		return 0, fmt.Errorf("commit object: %w", err)
	}
	cleanup = false
	return n, nil
}

// Open opens an object for streaming reads.
func (s *LocalFSStore) Open(_ context.Context, key string) (io.ReadCloser, error) {
	target, err := s.resolveKey(key)
	if err != nil {
		return nil, err
	}
	return os.Open(target)
}

// Delete removes an object if present (idempotent on missing files).
func (s *LocalFSStore) Delete(_ context.Context, key string) error {
	target, err := s.resolveKey(key)
	if err != nil {
		return err
	}
	err = os.Remove(target)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}
