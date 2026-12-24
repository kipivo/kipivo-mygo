package host

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
)

const maxLibrary = 64 << 20

var errHistoryChanged = errors.New("history version changed")

// A store is bound to one account. Writers compare the last observed file
// version under the same lock, including deletion and explicit conflict retry.
type historyStore struct{ path string }

func (h *Host) historyStore() (historyStore, error) {
	dir, err := h.runtime.privateDir("history")
	if err != nil {
		return historyStore{}, err
	}
	return historyStore{path: filepath.Join(dir, h.auth.owner()+".json")}, nil
}

func (store historyStore) load() (history, error) {
	raw, err := loadPrivate(store.path, maxLibrary)
	if err != nil {
		return history{}, err
	}
	var current history
	if raw != nil && json.Unmarshal(raw, &current.library) != nil {
		return history{}, errStore
	}
	current.enabled = raw != nil
	current.version = fingerprint(raw)
	return current, nil
}

// A nil replacement requests deletion. Deleting an absent file is idempotent,
// while recreating it from a stale window requires an explicit opt-in.
func (store historyStore) update(expected string, next *library) (string, error) {
	unlock, err := fileLock(store.path+".lock", false)
	if err != nil {
		return "", err
	}
	defer unlock()
	raw, err := loadPrivate(store.path, maxLibrary)
	if err != nil {
		return "", err
	}
	if (raw != nil || next != nil) && fingerprint(raw) != expected {
		return "", errHistoryChanged
	}
	if next == nil {
		if err := os.Remove(store.path); err != nil && !os.IsNotExist(err) {
			return "", errStore
		}
		return fingerprint(nil), nil
	}
	data, err := json.Marshal(next)
	if err != nil || len(data) > maxLibrary || atomicFile(store.path, data) != nil {
		return "", errStore
	}
	return fingerprint(data), nil
}
