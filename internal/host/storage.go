package host

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
)

var errStore = errors.New("STORE_FAILED")

func fingerprint(b []byte) string { v := sha256.Sum256(b); return hex.EncodeToString(v[:]) }

// Directory names and keys are chosen by the host. No path from the renderer
// is used to construct a profile filename.
func (r Runtime) privateDir(name string) (string, error) {
	if ensureProfile(r.Profile) != nil {
		return "", errStore
	}
	dir := filepath.Join(r.Profile, name)
	if ensureProfile(dir) != nil {
		return "", errStore
	}
	return dir, nil
}
func loadPrivate(path string, limit int64) ([]byte, error) {
	f, err := openPrivate(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, errStore
	}
	defer f.Close()
	i, err := f.Stat()
	if err != nil || !i.Mode().IsRegular() || !privateFile(f, i) || i.Size() > limit {
		return nil, errStore
	}
	raw, err := io.ReadAll(io.LimitReader(f, limit+1))
	if err != nil || int64(len(raw)) > limit {
		return nil, errStore
	}
	return raw, nil
}
func atomicFile(path string, raw []byte) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".updating-*")
	if err != nil {
		return errStore
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(raw); err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err != nil || closeErr != nil {
		return errStore
	}
	if os.Rename(f.Name(), path) != nil {
		return errStore
	}
	return nil
}

// Embed by value to preserve the flat Root and Key fields on disk. A saved
// path alone does not authorize a replacement directory at that location.
type projectRef struct {
	Root, Key string
}

func (i identity) reference() projectRef {
	return projectRef{Root: i.path, Key: i.key()}
}

func (ref projectRef) resolveProject(profile string) (identity, error) {
	dir, err := project(ref.Root, profile)
	if err != nil || ref.Key == "" || dir.key() != ref.Key {
		return identity{}, errProject
	}
	return dir, nil
}
