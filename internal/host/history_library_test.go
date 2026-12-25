package host

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"testing"
)

func TestLibrarySelectionAndRestoration(t *testing.T) {
	h := reviewHost(t)
	folder := h.space.folder
	chat := savedChat{Chat: Chat{ID: 55, Source: "codex", Title: "saved"}, Messages: []Exchange{{Answer: "ok"}}}
	h.space.history.Projects = []savedProject{
		{projectRef: projectRef{Root: "/different", Key: folder.key()}, Chats: []savedChat{chat, chat}},
		{projectRef: folder.reference(), Chats: []savedChat{chat}},
	}
	for i := range 102 {
		h.space.history.Projects = append(h.space.history.Projects, savedProject{
			projectRef: projectRef{Root: fmt.Sprintf("/sample/project-%d", i), Key: fmt.Sprint(i)}, Chats: []savedChat{chat},
		})
	}
	if s := h.snapshot(); s.Recent == nil || len(s.Recent) != 0 {
		t.Fatal("disabled history must return an empty list")
	}
	h.space.history.enabled = true
	h.space.permissions = access{write: true, browser: "localhost"}
	h.space.externalApproved = true
	if _, err := h.change(h.space.version, func() error { return h.space.enterProject(t.Context(), folder) }); err != nil {
		t.Fatal(err)
	}
	s := h.snapshot()
	if len(s.Recent) != 100 || s.Recent[0].Name != "project-0" || s.Recent[99].ID != "99" || s.Recent[0].Count != 1 {
		t.Fatal("recent projects must omit the active key and preserve order")
	}
	if len(s.Chats) != 2 || s.Chats[1].Source != "detached" || s.Chats[1].ID == chat.ID || s.Active.ID != s.Chats[0].ID {
		t.Fatal("restored the wrong project, chat handle or source")
	}
	if h.space.chats[1].size != 2 || h.space.externalApproved || s.AllowWrite || s.BrowserHost != "" {
		t.Fatal("activation lost the chat budget or retained a grant")
	}
}

func TestLibraryMergeLimitIsAllOrNothing(t *testing.T) {
	h := reviewHost(t)
	p := savedProject{projectRef: h.space.folder.reference()}
	for i := range maxChats + 1 {
		p.Chats = append(p.Chats, savedChat{Chat: Chat{Title: fmt.Sprint(i)}, Messages: []Exchange{{Answer: "ok"}}})
	}
	active, handle := h.space.current, h.space.next
	if err := h.space.merge(library{Projects: []savedProject{p}}); err != errLimit {
		t.Fatal("oversized merge accepted")
	}
	if len(h.space.chats) != 1 || h.space.current != active || h.space.next != handle {
		t.Fatal("rejected merge modified active chats")
	}
}

func historySetting(t *testing.T, h *Host, enabled bool) State {
	t.Helper()
	s, err := h.SaveHistory(t.Context(), h.space.version, enabled, "en")
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func TestHistoryRetryChecksVersionAfterConsent(t *testing.T) {
	first := reviewHost(t)
	first.loadLibrary()
	historySetting(t, first, true)
	second := New(first.runtime, first.dialogs)
	t.Cleanup(second.Close)
	second.loadLibrary()
	second.space.startChat("pi")
	second.space.folder = first.space.folder
	record := func(h *Host, title string) {
		h.space.current.Title = title
		h.space.current.messages = []Exchange{{Answer: title}}
		h.remember()
	}
	first.space.current.Source = "acp"
	record(first, "first")
	record(second, "local")
	if !second.snapshot().HistoryError {
		t.Fatal("did not detect stale writer")
	}
	consents := 0
	second.dialogs.Confirm = func(_ context.Context, kind, _, path, _ string) bool {
		if kind != "merge" || path != first.space.folder.path {
			t.Fatal("unexpected merge target")
		}
		consents++
		if consents == 2 {
			first.space.startChat("codex")
			record(first, "newer")
		}
		return consents != 1
	}
	if s := historySetting(t, second, true); !s.HistoryError || len(s.Chats) != 1 {
		t.Fatal("denied merge changed local history")
	}
	if s := historySetting(t, second, true); !s.HistoryError {
		t.Fatal("merge overwrote a change made during approval")
	}
	s := historySetting(t, second, true)
	if consents != 3 || s.HistoryError || len(s.Chats) != 3 || s.Chats[0].Title != "local" ||
		s.Chats[1].Title != "first" || s.Chats[2].Title != "newer" {
		t.Fatal("retry lost or duplicated a chat")
	}
	if s.Chats[0].Source != "pi" || s.Chats[1].Source != "detached" || s.Chats[2].Source != "detached" {
		t.Fatal("merge changed the local source or reattached a saved external agent")
	}
}

func TestHistoryExternalDeletionRequiresNewConsent(t *testing.T) {
	h := reviewHost(t)
	h.loadLibrary()
	h.space.current.messages = []Exchange{{Answer: "local"}}
	historySetting(t, h, true)
	store, err := h.historyStore()
	if err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(store.path)
	var data map[string]json.RawMessage
	if err != nil || json.Unmarshal(raw, &data) != nil || len(data) != 2 || string(data["format"]) != "2" || data["projects"] == nil {
		t.Fatal("unexpected on-disk history format")
	}
	if err := os.Remove(store.path); err != nil {
		t.Fatal(err)
	}
	h.remember()
	h.dialogs.Confirm = func(_ context.Context, kind, _, _, _ string) bool {
		if kind != "history" {
			t.Fatal("did not request opt-in after deletion")
		}
		return false
	}
	if s := historySetting(t, h, true); !s.HistoryError {
		t.Fatal("recreated deleted history without consent")
	}
	if _, err := os.Stat(store.path); !os.IsNotExist(err) {
		t.Fatal("deleted file returned")
	}
	h.dialogs.Confirm = func(context.Context, string, string, string, string) bool { return true }
	if s := historySetting(t, h, false); s.History || s.HistoryError || len(s.Messages) != 1 {
		t.Fatal("forget should accept a missing file and retain the active chat")
	}
}
