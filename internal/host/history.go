package host

import (
	"context"
	"path/filepath"
)

type history struct {
	library
	enabled, failed bool
	version         string
}

func (current *history) save(store historyStore) {
	version, err := store.update(current.version, &current.library)
	current.failed = err != nil
	if err == nil {
		current.version = version
	}
}

func (current *history) forget(store historyStore) error {
	version, err := store.update(current.version, nil)
	if err == errHistoryChanged {
		current.failed = true
		return nil
	}
	if err == nil {
		*current = history{version: version}
	}
	return err
}

func (h *Host) loadLibrary() {
	h.space.history = history{}
	if h.auth.offline() {
		return
	}
	store, err := h.historyStore()
	if err == nil {
		h.space.history, err = store.load()
	}
	h.space.history.failed = err != nil
}

func (h *Host) remember() {
	if !h.space.history.enabled {
		return
	}
	h.space.captureProject()
	store, err := h.historyStore()
	if err != nil {
		h.space.history.failed = true
		return
	}
	h.space.history.save(store)
}

func (h *Host) SaveHistory(ctx context.Context, rev int, enabled bool, locale string) (State, error) {
	return h.change(rev, func() error {
		if h.auth.offline() {
			return errAccount
		}
		store, err := h.historyStore()
		if err != nil {
			return err
		}
		current := &h.space.history
		if enabled == current.enabled && !current.failed {
			return nil
		}
		if enabled {
			return h.enableHistory(ctx, locale, store)
		}
		if !h.dialogs.Confirm(ctx, "forget", locale, filepath.Dir(store.path), "") {
			return nil
		}
		if ctx.Err() != nil {
			return errGone
		}
		return current.forget(store)
	})
}

// Only an explicit retry may adopt a newer file. Its version is checked again
// under the file lock after any native confirmation.
func (current history) candidate(store historyStore) (history, error) {
	if current.failed {
		return store.load()
	}
	return current, nil
}

func (h *Host) enableHistory(ctx context.Context, locale string, store historyStore) error {
	w := &h.space
	next, err := w.history.candidate(store)
	if err != nil {
		return err
	}
	switch {
	case !next.enabled:
		if !h.dialogs.Confirm(ctx, "history", locale, filepath.Dir(store.path), "") {
			return nil
		}
	case next.version != w.history.version && w.folder.path != "":
		if !h.dialogs.Confirm(ctx, "merge", locale, w.folder.path, "") {
			return nil
		}
		if !w.folder.valid() || ctx.Err() != nil {
			return errGone
		}
		if err := w.merge(next.library); err != nil {
			return err
		}
	}
	if ctx.Err() != nil {
		return errGone
	}
	next.enabled = true
	w.history = next
	h.remember()
	return nil
}

func (h *Host) Reopen(ctx context.Context, rev int, id, locale string) (State, error) {
	return h.change(rev, func() error {
		folder, err := h.space.history.resolve(id, h.runtime.Profile)
		if err != nil {
			return err
		}
		if !h.dialogs.Confirm(ctx, "reopen", locale, folder.path, "") {
			return nil
		}
		if !folder.valid() || ctx.Err() != nil {
			return errProject
		}
		if h.space.history.failed {
			return errStore
		}
		h.activateProject(folder)
		return nil
	})
}
