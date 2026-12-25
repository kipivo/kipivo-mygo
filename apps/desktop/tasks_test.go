package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"kipivo-mygo/internal/host"
)

// Exercise the same detached entry point when os.Executable is the test binary.
func init() {
	if len(os.Args) == 2 && os.Args[1] == host.ServiceFlag {
		main()
		os.Exit(0)
	}
}
func testProfile(root string) string {
	name := "development"
	if os.Getenv("KIPIVO_TEST_BUNDLE") != "" {
		name = "desktop"
	}
	return filepath.Join(root, ".kipivo-mygo", name)
}

func TestDetachedTasks(t *testing.T) {
	r, dir := fixtureRuntime(t)
	r.Profile = testProfile(filepath.Dir(dir))
	var calls atomic.Int32
	fired := make(chan struct{}, 1)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Tools    []struct{ Function struct{ Name string } }
			Messages []struct {
				Role    string
				Content json.RawMessage
			}
		}
		if json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body) != nil || len(body.Messages) == 0 {
			t.Error("missing model request")
			return
		}
		for _, v := range body.Tools {
			switch v.Function.Name {
			case "list", "outline", "read", "read_output", "repo_map", "search":
			default:
				t.Error("inherited foreground tool")
			}
		}
		if len(body.Tools) != 6 || !strings.Contains(string(body.Messages[len(body.Messages)-1].Content), "detached task") {
			t.Error("unexpected task context")
		}
		w.Header().Set("Content-Type", "text/event-stream")
		if calls.Add(1) == 2 {
			fired <- struct{}{}
			w.(http.Flusher).Flush()
			select {
			case <-r.Context().Done():
			case <-time.After(6 * time.Second):
				t.Error("cancel did not reach model")
			}
			return
		}
		io.WriteString(w, "data: {\"id\":\"test\",\"model\":\"sample\",\"object\":\"chat.completion.chunk\",\"created\":1,\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"content\":\"Saved local answer\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n")
	}))
	defer srv.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	h, s := testHost(t, r, dir, true)
	s, err := h.Provider(ctx, s.Revision, fixtureProfile(srv.URL))
	check(t, err)
	s, err = h.Grant(ctx, s.Revision, host.Grant{Kind: "write", Enabled: true})
	check(t, err)
	profile := s.Active.Source
	do := func(action, id string, start int64) host.TaskList {
		t.Helper()
		result, err := h.Tasks(ctx, s.Revision, host.TaskRequest{Action: action, ID: id, Title: "Standalone", Goal: "detached task", Start: start, Provider: profile})
		check(t, err)
		return result
	}
	wait := func(id, status string) host.TaskList {
		t.Helper()
		for ctx.Err() == nil {
			view := do("list", id, 0)
			for _, item := range view.Items {
				if item.ID == id {
					if item.Status == status {
						return view
					}
					if item.Status == "failed" || item.Status == "interrupted" {
						t.Fatalf("task %s %s", item.Status, item.Error)
					}
				}
			}
			time.Sleep(100 * time.Millisecond)
		}
		t.Fatal("worker never reached expected status")
		return host.TaskList{}
	}
	do("pause", "", 0)
	queued := do("create", "", time.Now().Add(650*time.Millisecond).UnixMilli())
	if len(queued.Items) != 1 || !queued.Paused || queued.Running {
		t.Fatal("paused queue")
	}
	do("start", "", 0)
	h.Close()
	// Do not reconnect a desktop until the detached process itself saves the result.
	result := filepath.Join(r.Profile, "tasks", queued.Selected+".txt")
	for ctx.Err() == nil {
		if info, err := os.Stat(result); err == nil {
			if info.Mode().Perm() != 0600 {
				t.Fatal("result is exposed")
			}
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	check(t, ctx.Err())
	h, s = testHost(t, r, dir, true)
	done := wait(queued.Selected, "done")
	if done.Goal != "detached task" || done.Answer != "Saved local answer" || s.History {
		t.Fatal("lost task result")
	}
	retry := do("retry", done.Selected, 0)
	if retry.Selected == done.Selected {
		t.Fatal("retry overwrote result")
	}
	select {
	case <-fired:
	case <-ctx.Done():
		t.Fatal("retry never ran")
	}
	do("cancel", retry.Selected, 0)
	wait(retry.Selected, "canceled")
	future := do("create", "", time.Now().Add(time.Minute).UnixMilli())
	do("cancel", future.Selected, 0)
	wait(future.Selected, "canceled")
	do("delete", retry.Selected, 0)
	do("delete", future.Selected, 0)
	if view := do("delete", done.Selected, 0); len(view.Items) > 0 {
		t.Fatal("task retained")
	}
	if _, err := os.Stat(result); !os.IsNotExist(err) {
		t.Fatal("result retained")
	}
	for ctx.Err() == nil && do("list", "", 0).Running {
		time.Sleep(80 * time.Millisecond)
	}
	if ctx.Err() != nil || calls.Load() != 2 {
		t.Fatal("worker did not stop exactly once")
	}
}

func TestTaskConsent(t *testing.T) {
	r, dir := fixtureRuntime(t)
	ctx := t.Context()
	h, s := testHost(t, r, dir, false)
	s, err := h.Provider(ctx, s.Revision, fixtureProfile("http://127.0.0.1:4010"))
	check(t, err)
	for _, source := range []string{"codex", s.Active.Source} {
		if _, err := h.Tasks(ctx, s.Revision, host.TaskRequest{Action: "create", Provider: source, Goal: "no prompt", Title: "invalid"}); err == nil {
			t.Fatal("consent or profile bypassed")
		}
	}
	v, err := h.Tasks(ctx, s.Revision, host.TaskRequest{Action: "list"})
	check(t, err)
	if len(v.Items) != 0 {
		t.Fatal("unauthorized task queued")
	}
}
