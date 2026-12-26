package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"kipivo-mygo/internal/host"
)

// Run the distributed terminal and its actual Pi, Git and search helpers.
// Never borrow the developer's account, model, PATH entries or working tree.
type terminalFixture struct {
	t                        *testing.T
	exe, home, dir, endpoint string
	calls                    atomic.Int32
}

func terminalApp(t *testing.T) *terminalFixture {
	t.Helper()
	exe := os.Getenv("KIPIVO_TEST_CLI")
	if exe == "" {
		t.Skip("set KIPIVO_TEST_CLI to a built kipivo binary")
	}
	if !filepath.IsAbs(exe) {
		t.Fatal("KIPIVO_TEST_CLI must be absolute")
	}
	f := &terminalFixture{t: t, exe: exe, home: t.TempDir(), dir: t.TempDir()}
	if err := os.WriteFile(filepath.Join(f.dir, "sample.txt"), []byte("original fixture\n"), 0600); err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(http.HandlerFunc(f.model))
	t.Cleanup(server.Close)
	f.endpoint = server.URL + "/v1"
	return f
}

func (f *terminalFixture) command(ctx context.Context, args ...string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, f.exe, args...)
	cmd.Dir = f.dir
	cmd.Env = []string{"HOME=" + f.home, "USERPROFILE=" + f.home, "CFFIXED_USER_HOME=" + f.home, "TERM=xterm-256color", "TZ=Asia/Shanghai", "LANG=en_US.UTF-8", "PATH=/usr/bin:/bin"}
	for _, key := range []string{"SYSTEMROOT", "WINDIR", "TEMP", "TMP", "TMPDIR"} {
		if s := os.Getenv(key); s != "" {
			cmd.Env = append(cmd.Env, key+"="+s)
		}
	}
	return cmd
}
func (f *terminalFixture) invoke(input string, ok bool, args ...string) string {
	f.t.Helper()
	ctx, cancel := context.WithTimeout(f.t.Context(), 35*time.Second)
	defer cancel()
	cmd := f.command(ctx, args...)
	var out, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr, cmd.Stdin = &out, &stderr, strings.NewReader(input)
	err := cmd.Run()
	if strings.Contains(out.String()+stderr.String(), "hidden-fixture-key") {
		f.t.Fatal("key appeared in CLI output")
	}
	if (err == nil) != ok {
		f.t.Fatalf("unexpected command status %v (diagnostic %q)", err, stderr.String())
	}
	if !ok {
		return stderr.String()
	}
	return out.String()
}

func (f *terminalFixture) connect() {
	f.t.Helper()
	result := f.invoke("hidden-fixture-key\n", true, "--json", "models", "add", "--name", "Fixture", "--model", "sample", "--base-url", f.endpoint, "--key-stdin")
	var profile host.Profile
	if json.Unmarshal([]byte(result), &profile) != nil || profile.ID == "" || profile.Model != "sample" || !profile.HasKey {
		f.t.Fatal("model was not saved")
	}
}

func (f *terminalFixture) model(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Tools    []struct{ Function struct{ Name string } }
		Messages []struct {
			Role    string
			Content json.RawMessage
		}
	}
	if r.Method != http.MethodPost || r.URL.Path != "/v1/chat/completions" || json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body) != nil || len(body.Messages) == 0 {
		f.t.Error("unexpected fixture request")
		http.Error(w, "invalid", 400)
		return
	}
	f.calls.Add(1)
	var tools []string
	for _, fn := range body.Tools {
		tools = append(tools, fn.Function.Name)
	}
	for _, name := range []string{"browser", "web_search", "shell"} {
		if slices.Contains(tools, name) {
			f.t.Error("unavailable tool advertised", name)
		}
	}
	user := ""
	for _, m := range body.Messages {
		if m.Role == "user" {
			user = string(m.Content)
		}
	}
	writable := strings.Contains(user, "direct-edit") || strings.Contains(user, "branch-edit")
	if writable != slices.Contains(tools, "write") || writable != slices.Contains(tools, "edit") {
		f.t.Error("incorrect write grant")
	}
	w.Header().Set("Content-Type", "text/event-stream")
	send := func(delta map[string]any, finish any) {
		data, _ := json.Marshal(map[string]any{"id": "unit", "model": "sample", "object": "chat.completion.chunk", "created": 1, "choices": []any{map[string]any{"index": 0, "delta": delta, "finish_reason": finish}}})
		fmt.Fprintf(w, "data: %s\n\n", data)
		w.(http.Flusher).Flush()
	}
	send(map[string]any{"role": "assistant"}, nil)
	last := body.Messages[len(body.Messages)-1]
	tool := func(name string, args map[string]string) {
		raw, _ := json.Marshal(args)
		send(map[string]any{"tool_calls": []any{map[string]any{"index": 0, "id": "call_" + name, "type": "function", "function": map[string]string{"name": name, "arguments": string(raw)}}}}, nil)
		send(map[string]any{}, "tool_calls")
	}
	switch {
	case last.Role == "tool":
		if !writable && !bytes.Contains(last.Content, []byte("original fixture")) {
			f.t.Error("project tool failed")
		}
		send(map[string]any{"content": "tool-success"}, nil)
		send(map[string]any{}, "stop")
	case strings.Contains(user, "read-fixture"):
		tool("read", map[string]string{"path": "sample.txt"})
	case strings.Contains(user, "search-fixture"):
		tool("search", map[string]string{"pattern": "original fixture"})
	case writable:
		tool("edit", map[string]string{"path": "sample.txt", "before": "original", "after": "edited"})
	case strings.Contains(user, "review-fixture"):
		path := "sample.txt"
		if strings.Contains(user, "second.txt") {
			path = "second.txt"
		}
		send(map[string]any{"content": fmt.Sprintf("```diff\n--- a/%[1]s\n+++ b/%[1]s\n@@ -1 +1 @@\n-original fixture\n+reviewed fixture\n```", path)}, nil)
		send(map[string]any{}, "stop")
	case strings.Contains(user, "hold-fixture"):
		send(map[string]any{"content": "waiting-for-cancel"}, nil)
		select {
		case <-r.Context().Done():
		case <-time.After(15 * time.Second):
			f.t.Error("model did not receive cancellation")
		}
		return
	default:
		send(map[string]any{"content": "local-"}, nil)
		send(map[string]any{"content": "answer"}, nil)
		send(map[string]any{}, "stop")
	}
	_, _ = io.WriteString(w, "data: [DONE]\n\n")
}

func TestTerminalPackagedCLI(t *testing.T) {
	f := terminalApp(t)
	f.connect()
	for _, q := range []string{"read-fixture", "search-fixture"} {
		out := f.invoke(q, true, "--json", "-p", "summarize")
		var reply struct{ Answer string }
		if json.Unmarshal([]byte(out), &reply) != nil || reply.Answer != "tool-success" || strings.Contains(out, q) {
			t.Error("unexpected piped reply")
		}
	}
	if out := f.invoke("", true, "chat", "simple"); strings.TrimSpace(out) != "local-answer" {
		t.Error("chat reply")
	}
	if out := f.invoke("", true, "-p", "tasks"); strings.TrimSpace(out) != "local-answer" {
		t.Fatal("prompt mistaken for command")
	}
	if out := f.invoke("", true, "--mode", "review", "--json", "-p", "review-fixture"); !strings.Contains(out, `"status":"pending"`) {
		t.Fatal("no pending proposal")
	}
	count := f.calls.Load()
	for _, args := range [][]string{{"--json", "--mode", "auto", "-p", "direct-edit"}, {"--json", "tasks", "add", "one-off"}, {"--json", "schedule", "Every weekday at 9 am read-fixture"}} {
		if err := f.invoke("", false, args...); !strings.Contains(err, "ACCESS_REQUIRED") {
			t.Errorf("expected access denial, got %s", err)
		}
	}
	if out := f.invoke("", true, "--json", "schedule", "--dry-run", "每个工作日上午9点整理进度"); !strings.Contains(out, "weekdays") || !strings.Contains(out, "Asia/Shanghai") {
		t.Error("schedule preview")
	}
	// In the terminal's Shanghai timezone this instant is already the next day.
	day := time.Now().UTC().AddDate(0, 0, 2).Format(time.DateOnly)
	at := day + "T17:00:00-08:00"
	var preview struct {
		Goal, Zone string
		Next       []string
	}
	out := f.invoke("", true, "--json", "tasks", "add", "--at", at, "--dry-run", "Read {{date}}")
	if json.Unmarshal([]byte(out), &preview) != nil || preview.Zone != "-08:00" || preview.Goal != "Read "+day || !slices.Equal(preview.Next, []string{at}) {
		t.Error("one-time preview lost its local date or offset")
	}
	if out := f.invoke("", true, "--json", "routines"); strings.TrimSpace(out) != "[]" {
		t.Error("preview or denied plan persisted")
	}
	content, err := os.ReadFile(filepath.Join(f.dir, "sample.txt"))
	if err != nil || string(content) != "original fixture\n" || count != f.calls.Load() {
		t.Error("noninteractive changes or unauthorized model use")
	}
	var tmpl host.TaskTemplate
	if json.Unmarshal([]byte(f.invoke("", true, "--json", "templates", "add", "--title", "Brief", "check $ARGUMENTS")), &tmpl) != nil || tmpl.ID == "" {
		t.Fatal("template not saved")
	}
	if out := f.invoke("", true, "--json", "tasks", "add", "--template", tmpl.ID, "--args", "todo", "--dry-run"); !strings.Contains(out, "check todo") {
		t.Error("template expansion")
	}
	if out := f.invoke("", true, "--json", "tasks"); strings.TrimSpace(out) != "[]" {
		t.Error("dry run persisted")
	}
	if err = filepath.WalkDir(f.home, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if !d.IsDir() {
			data, _ := os.ReadFile(path)
			if bytes.Contains(data, []byte("read-fixture")) || bytes.Contains(data, []byte("review-fixture")) {
				t.Error("terminal transcript persisted")
			}
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
}
