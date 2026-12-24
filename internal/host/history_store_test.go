package host

import (
	"context"
	"testing"
)

func TestHistoryWriterContentionRetainsLocalChanges(t *testing.T) {
	h := reviewHost(t)
	h.loadLibrary()
	historySetting(t, h, true)
	store, err := h.historyStore()
	if err != nil {
		t.Fatal(err)
	}
	unlock, err := fileLock(store.path+".lock", false)
	if err != nil {
		t.Fatal(err)
	}
	h.space.current.messages = []Exchange{{Answer: "retained"}}
	h.remember()
	unlock()
	if !h.snapshot().HistoryError {
		t.Fatal("failed save was not reported")
	}
	if before, err := store.load(); err != nil || len(before.Projects) != 0 {
		t.Fatal("busy writer changed the file")
	}
	h.dialogs.Confirm = func(context.Context, string, string, string, string) bool {
		t.Fatal("unchanged version needs no merge")
		return false
	}
	if s := historySetting(t, h, true); s.HistoryError {
		t.Fatal("could not retry the pending save")
	}
	after, err := store.load()
	if err != nil || len(after.Projects) != 1 || len(after.Projects[0].Chats) != 1 {
		t.Fatal("local changes were lost on retry")
	}
}

func TestHistoryCorruptFileSurvivesRetry(t *testing.T) {
	h := reviewHost(t)
	store, err := h.historyStore()
	if err != nil {
		t.Fatal(err)
	}
	if err := atomicFile(store.path, []byte("{")); err != nil {
		t.Fatal(err)
	}
	h.loadLibrary()
	if s := h.snapshot(); s.History || !s.HistoryError {
		t.Fatal("malformed history appeared usable")
	}
	if _, err := h.SaveHistory(t.Context(), h.space.version, true, "en"); err != errStore {
		t.Fatal("retry accepted malformed history")
	}
	if raw, err := loadPrivate(store.path, maxLibrary); err != nil || string(raw) != "{" {
		t.Fatal("retry destroyed the original file")
	}
}
