package main

import (
	"bytes"
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	tea "charm.land/bubbletea/v2"
	"kipivo-mygo/internal/agent"
	"kipivo-mygo/internal/host"
)

func testClient() *client {
	return &client{in: strings.NewReader(""), out: io.Discard, errOut: io.Discard, profile: "dev", locale: "en", folder: ".", mode: "ask"}
}

func TestTerminalRuntimeLayout(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	t.Setenv("PATH", t.TempDir())
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	exe, err = filepath.EvalSymlinks(exe)
	if err != nil {
		t.Fatal(err)
	}
	prod, ext := "desktop", ""
	switch runtime.GOOS {
	case "linux":
		prod = "cli"
	case "windows":
		ext = ".exe"
	}
	helpers := filepath.Join(filepath.Dir(exe), "Helpers")
	for profile, dir := range map[string]string{"prod": prod, "dev": "development"} {
		r, err := host.TerminalRuntime(profile)
		if err != nil || r.Profile != filepath.Join(home, ".kipivo-mygo", dir) {
			t.Fatalf("wrong %s profile: %v", profile, err)
		}
		if r.Worker != filepath.Join(helpers, "kipivo-agent"+ext) || r.Core != filepath.Join(helpers, "kipivo-core"+ext) || r.RG != filepath.Join(helpers, "rg"+ext) {
			t.Fatal("terminal helper paths do not match the package layout")
		}
	}
	if _, err := host.TerminalRuntime("../other"); err == nil {
		t.Error("arbitrary profile path accepted")
	}
}

func TestTerminalPlainAndJSON(t *testing.T) {
	var out bytes.Buffer
	c := testClient()
	c.out = &out
	if err := c.execute(t.Context(), []string{"--help"}); err != nil || !strings.Contains(out.String(), "schedule") {
		t.Fatalf("help %v", err)
	}
	for _, args := range [][]string{{"--lang", "zh-CN", "--help"}, {"--help", "--lang=zh-CN"}} {
		out.Reset()
		localized := testClient()
		localized.out = &out
		if err := localized.execute(t.Context(), args); err != nil || !strings.Contains(out.String(), "在终端中与项目对话") {
			t.Errorf("language override for help: %v", err)
		}
	}
	for _, args := range [][]string{{"-p"}, {"--json"}, {"--mode", "bad", "-p"}, {"--profile", "private", "models"}, {"--unknown"}, {"tasks", "missing", "abc"}} {
		if err := testClient().execute(t.Context(), args); !errors.Is(err, invalid) {
			t.Errorf("arguments %q: %v", args, err)
		}
	}
	if v, err := readText(t.Context(), strings.NewReader("你好\n"), 3); v != "你好" || err != nil {
		t.Fatal(v, err)
	}
	for _, in := range []string{"\x00", "😎😎😎😎", "\xff"} {
		if _, err := readText(t.Context(), strings.NewReader(in), 3); err == nil {
			t.Error("accepted invalid input")
		}
	}
	if s := safe("\x1b]52;c;x\x07\u009b\u202e\n=\r\t你"); s != "]52;c;x\n=\t你" {
		t.Fatal(s)
	}
	if _, msg := c.diagnostic(errors.New("private text here")); strings.Contains(msg, "private") {
		t.Fatal("leaked raw diagnostic")
	}
	if language("zh_CN.UTF-8") != "zh-CN" || language("en_GB") != "en" {
		t.Error("unexpected locale")
	}
}

func TestReadTextCancelsWithoutEOF(t *testing.T) {
	for _, limit := range []int{4096, 16000} {
		reader, writer := io.Pipe()
		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan error, 1)
		go func() {
			text, err := readText(ctx, reader, limit)
			if text != "" {
				err = errors.New("returned partial input")
			}
			done <- err
		}()
		_, err := io.WriteString(writer, "partial")
		cancel()
		if err != nil {
			t.Fatal(err)
		}
		select {
		case err := <-done:
			if !errors.Is(err, context.Canceled) {
				t.Error(err)
			}
		case <-time.After(2 * time.Second):
			t.Error("read blocked waiting for EOF")
		}
		writer.Close()
		reader.Close()
	}
}

func TestExplicitPromptRouting(t *testing.T) {
	for _, token := range []string{"models", "chat", "tasks", "help", "serve"} {
		if got := invocation([]string{"--project", "dir", "--json", "-p", token}); !slices.Equal(got, []string{"--project", "dir", "--json", "chat", token}) {
			t.Error(got)
		}
	}
	for _, args := range [][]string{{"chat", "--", "-p"}, {"tasks", "add", "--title", "-p"}, {"--", "-p"}, {"--model", "-p", "q"}} {
		if !slices.Equal(invocation(args), args) {
			t.Error(args)
		}
	}
}

func TestApprovalPolicy(t *testing.T) {
	c := testClient()
	calls := 0
	c.prompt = func(ctx context.Context, q string) bool {
		calls++
		if strings.ContainsAny(q, "\x1b\r") {
			t.Error("control sequence in question")
		}
		return true
	}
	if c.confirm(t.Context(), "write", "en", "project", "") || c.approve(t.Context(), "save") {
		t.Fatal("pipe granted access")
	}
	c.interactive = true
	c.json = true
	if c.setMode(t.Context(), "auto") != denied || c.confirm(t.Context(), "routine", "en", "project", "") {
		t.Fatal("JSON granted access")
	}
	c.json = false
	for _, kind := range []string{"shell", "apply", "browser", "other", "signin"} {
		if c.confirm(t.Context(), kind, "en", "project", "") {
			t.Errorf("granted %s", kind)
		}
	}
	canceled, cancel := context.WithCancel(t.Context())
	cancel()
	if c.confirm(canceled, "write", "en", "project", "") || calls != 0 {
		t.Fatal("prompted without authority")
	}
	c.reviewDiff = "--- a/\x1btest\n+++ b/test\n"
	if !c.confirm(t.Context(), "apply", "en", "project", "") || calls != 1 {
		t.Fatal("missing approved review")
	}
}

func TestProfileResolution(t *testing.T) {
	c := testClient()
	c.state.Profiles = []host.Profile{{ID: "a", Name: "A name", Model: "shared"}, {ID: "b", Name: "B name", Model: "shared"}}
	c.state.Active.Source = "b"
	for name, want := range map[string]string{"a": "a", "b": "b", "": "b", "A NAME": "a"} {
		if got, err := c.profileID(name); got != want || err != nil {
			t.Error(name, got, err)
		}
	}
	if _, err := c.profileID("shared"); !errors.Is(err, notFound) {
		t.Error("ambiguous profile selected")
	}
	c.state.Active.Source = "A name"
	if _, err := c.profileID(""); err == nil {
		t.Error("missing active ID silently resolved by display name")
	}
}

func TestPlanRequest(t *testing.T) {
	now := time.Date(2026, 3, 7, 18, 0, 0, 0, time.UTC)
	opts := planOptions{zone: "America/New_York"}
	req, err := opts.request(host.ParseTaskText("Tomorrow at 9 am weekly review"), now)
	if err != nil || req.Zone != opts.zone || time.UnixMilli(req.Start).UTC().Format(time.RFC3339) != "2026-03-08T13:00:00Z" {
		t.Fatal("DST conversion", req, err)
	}
	once := agent.TaskDraft{Kind: "once", Goal: "day {{date}}"}
	at := planOptions{at: "2026-03-08T21:00:00-07:00"}
	dated, err := at.request(once, now)
	if err != nil || dated.Zone != "-07:00" {
		t.Fatal("lost timestamp offset", dated, err)
	}
	at.zone = opts.zone
	if zoned, err := at.request(once, now); err != nil || zoned.Zone != opts.zone || zoned.Start != dated.Start {
		t.Fatal("explicit zone changed the instant", zoned, err)
	}
	for _, offset := range []string{"+00:60", "-24:00", "+25:01"} {
		at.at = "2026-03-10T21:00:00" + offset
		if _, err := at.request(once, now); err == nil {
			t.Errorf("invalid offset %s accepted", offset)
		}
	}
	weekly := host.ParseTaskText("Every Sunday at 9:15 am check files")
	req, err = opts.request(weekly, now)
	if err != nil || req.Schedule == nil || req.Schedule.Minute != 555 || !slices.Equal(req.Schedule.Weekdays, []int{0}) || req.Action != "routine-save" {
		t.Fatal(req, err)
	}
	if _, err = opts.request(agent.TaskDraft{Kind: "once", Date: "tomorrow", At: "02:15", Goal: "no such minute"}, now); err == nil {
		t.Fatal("DST gap accepted")
	}
	if _, err = opts.request(agent.TaskDraft{Kind: "once", Date: "today", At: "01:00", Goal: "past"}, now); err == nil {
		t.Fatal("past time accepted")
	}
	for _, o := range []planOptions{{}, {zone: "UTC", worktree: true}, {zone: "UTC", at: "2026-04-02T00:00:00Z"}} {
		if _, err = o.request(weekly, now); err == nil {
			t.Error("invalid schedule accepted")
		}
	}
}

func TestSlashCommandsAndProtectedInput(t *testing.T) {
	args, err := splitCommand(`project "C:\My Files\foo" '$USER' ""`)
	if err != nil || !slices.Equal(args, []string{"project", `C:\My Files\foo`, "$USER", ""}) {
		t.Fatal(args, err)
	}
	if _, err = splitCommand(`project "oops`); err == nil {
		t.Error("unterminated quote")
	}
	args, err = splitCommand(`tasks add --title="Team digest" Summarize today's notes`)
	if err != nil || !slices.Equal(args, []string{"tasks", "add", "--title=Team digest", "Summarize", "today's", "notes"}) {
		t.Fatal(args, err)
	}
	c := testClient()
	c.interactive = true
	c.inTUI = true
	if err = c.runLine(t.Context(), "/unknown do not send"); err != invalid {
		t.Fatal(err)
	}
	if err = c.runLine(t.Context(), "每周五下午五点生成周报"); err != nil || c.draft == nil || c.draft.At != "17:00" {
		t.Fatal("offline draft")
	}
	m := newScreen(t.Context(), c)
	m.input.Focus()
	m.Update(tea.WindowSizeMsg{Width: 36, Height: 10})
	m.setLine("/rout")
	m.key("tab")
	if m.input.Value() != "/routines " {
		t.Fatalf("completion %q", m.input.Value())
	}
	m.setLine("/mode")
	m.key("enter")
	if len(m.menu) != 3 || m.picker != "mode" {
		t.Fatal("mode selection")
	}
	m.key("esc")
	m.state.profiles = []host.Profile{{ID: "demo", Name: "Fixture", Model: "sample"}}
	m.setLine("/mode")
	m.key("up")
	m.key("enter")
	if m.picker != "model" {
		t.Fatal("explicit keyboard selection ignored")
	}
	m.key("esc")
	m.submit("/connect")
	for _, value := range []string{"Demo", "fixture", "http://127.0.0.1:1234/v1"} {
		m.field.SetValue(value)
		m.connectKey(tea.KeyPressMsg{Code: tea.KeyEnter})
	}
	m.field.SetValue("secret-for-display-test")
	if m.connectStep != 4 || strings.Contains(m.View().Content, "secret") || !strings.Contains(m.View().Content, "•") {
		t.Fatal("unmasked credential")
	}
	m.connectKey(tea.KeyPressMsg{Code: tea.KeyEsc})
	if m.field.Value() != "" || m.provider.Key != "" || len(m.history) != 0 || m.connectStep != 0 {
		t.Fatal("credential retained")
	}
	m.cancel = func() {}
	d := &confirmation{text: "project\nfile\n" + strings.Repeat("line\n", 20), reply: make(chan bool, 1)}
	m.dialog = d
	m.wrapDialog()
	m.dialogKey("end")
	last := m.offset
	m.dialogKey("up")
	if last <= 1 || m.offset != last-1 {
		t.Fatal("approval scroll did not leave the last page")
	}
	m.Update(tea.PasteMsg{Content: "y\n"})
	if len(d.reply) != 0 {
		t.Fatal("paste granted access")
	}
	m.dialogKey("enter")
	if <-d.reply {
		t.Fatal("default must decline")
	}
}

func TestNarrowChineseTerminal(t *testing.T) {
	c := testClient()
	c.locale = "zh-CN"
	m := newScreen(t.Context(), c)
	m.Update(tea.WindowSizeMsg{Width: 28, Height: 9})
	m.setLine("/mod")
	if !strings.Contains(m.View().Content, "选择") {
		t.Error("missing Chinese menu")
	}
	m.setLine("测试多行输入")
	m.key("alt+enter")
	m.input.InsertString("工作计划")
	if m.input.Value() != "测试多行输入\n工作计划" {
		t.Error("multiline edit failed")
	}
	m.dialog = &confirmation{text: strings.Repeat("中文说明\t安全预览\n", 30), reply: make(chan bool, 1)}
	m.wrapDialog()
	for _, line := range strings.Split(m.View().Content, "\n") {
		if displayWidth(line) > m.width {
			t.Errorf("overflow at %d cells", displayWidth(line))
		}
	}
	m.dialogKey("pgdown")
	m.Update(tea.WindowSizeMsg{Width: 22, Height: 8})
	if m.offset != 0 || len(m.dialog.lines) < 30 {
		t.Error("stale confirmation layout")
	}
}

func TestTUICancelPromptAndStream(t *testing.T) {
	c := testClient()
	c.inTUI = true
	c.interactive = true
	m := newScreen(t.Context(), c)
	listen := m.begin(func(ctx context.Context) error {
		c.emit(host.Event{Type: "delta", Text: "content\x1b[0m"})
		c.emit(host.Event{Type: "replace", Text: "replacement"})
		if c.approve(ctx, "apply?") {
			t.Error("cancellation granted access")
		}
		return ctx.Err()
	})
	for range 3 {
		_, listen = m.Update(listen())
	}
	if m.stream != "replacement" || m.dialog == nil {
		t.Fatal("missing stream or prompt")
	}
	m.dialogKey("ctrl+c")
	m.Update(listen())
	m.work.Wait()
	if m.cancel != nil || m.dialog != nil || !strings.Contains(m.notice, "Stopped") {
		t.Fatal("canceled request did not return to input")
	}
}
