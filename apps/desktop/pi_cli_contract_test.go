package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"sync/atomic"
	"testing"
	"time"

	"kipivo-mygo/internal/host"
)

// Optional test against an installed Pi. Use a disposable home, a local model
// and synthetic files so the installed tool never needs an actual account.
func TestInstalledPi(t *testing.T) {
	bin := os.Getenv("KIPIVO_TEST_PI")
	if bin == "" {
		t.Skip("select an installed Pi with KIPIVO_TEST_PI")
	}
	r, dir := fixtureRuntime(t)
	r.Pi = bin
	home := t.TempDir()
	t.Setenv("HOME", home)
	for _, key := range []string{"HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY"} {
		t.Setenv(key, "")
	}
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request struct {
			Tools []struct{ Function struct{ Name string } }
		}
		if r.URL.Path != "/v1/chat/completions" || json.NewDecoder(io.LimitReader(r.Body, 2<<20)).Decode(&request) != nil {
			t.Error("unexpected request")
			http.Error(w, "bad", 400)
			return
		}
		count := calls.Add(1)
		var tools []string
		for _, tool := range request.Tools {
			tools = append(tools, tool.Function.Name)
		}
		slices.Sort(tools)
		expected := []string{"find", "grep", "ls", "read"}
		if count > 1 {
			expected = []string{"find", "grep", "ls", "project_edit", "project_write", "read"}
		}
		if !slices.Equal(tools, expected) {
			t.Errorf("unexpected Pi tools %v", tools)
		}
		w.Header().Set("Content-Type", "text/event-stream")
		io.WriteString(w, "data: {\"id\":\"test\",\"model\":\"local-fixture\",\"object\":\"chat.completion.chunk\",\"created\":1,\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\"},\"finish_reason\":null}]}\n\n")
		if count == 2 {
			io.WriteString(w, "data: {\"id\":\"test\",\"model\":\"local-fixture\",\"object\":\"chat.completion.chunk\",\"created\":1,\"choices\":[{\"index\":0,\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"one\",\"type\":\"function\",\"function\":{\"name\":\"project_write\",\"arguments\":\"{\\\"path\\\":\\\"pi-output.txt\\\",\\\"content\\\":\\\"verified\\\"}\"}}]},\"finish_reason\":null}]}\n\n")
			io.WriteString(w, "data: {\"id\":\"test\",\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"tool_calls\"}]}\n\n")
		} else {
			io.WriteString(w, "data: {\"id\":\"test\",\"model\":\"local-fixture\",\"object\":\"chat.completion.chunk\",\"created\":1,\"choices\":[{\"index\":0,\"delta\":{\"content\":\"Local completion\"},\"finish_reason\":\"stop\"}]}\n\n")
		}
		io.WriteString(w, "data: [DONE]\n\n")
	}))
	defer srv.Close()
	folder := filepath.Join(home, ".pi", "agent")
	check(t, os.MkdirAll(folder, 0700))
	check(t, os.WriteFile(filepath.Join(folder, "settings.json"), []byte(`{"defaultProvider":"local-only","defaultModel":"local-fixture","retry":{"enabled":false}}`), 0600))
	config := fmt.Sprintf(`{"providers":{"local-only":{"baseUrl":%q,"api":"openai-completions","apiKey":"dummy","models":[{"id":"local-fixture"}]}}}`, srv.URL+"/v1")
	check(t, os.WriteFile(filepath.Join(folder, "models.json"), []byte(config), 0600))
	ctx, cancel := context.WithTimeout(t.Context(), 35*time.Second)
	defer cancel()
	h, s := testHost(t, r, dir, true)
	for _, write := range []bool{false, true} {
		var err error
		s, err = h.Grant(ctx, s.Revision, host.Grant{Kind: "write", Enabled: write})
		check(t, err)
		next, err := h.Send(ctx, host.TurnRequest{Revision: s.Revision, Question: "Synthetic message", Locale: "en"}, nil)
		check(t, err)
		last := next.Messages[len(next.Messages)-1]
		if last.Answer != "Local completion" || last.Error != "" {
			t.Fatalf("Pi result %s, request count %d", last.Error, calls.Load())
		}
		if write {
			data, err := os.ReadFile(filepath.Join(dir, "pi-output.txt"))
			check(t, err)
			if string(data) != "verified" {
				t.Fatal("project_write failed")
			}
		}
		s = next
	}
}
