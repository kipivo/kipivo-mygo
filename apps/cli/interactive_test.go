//go:build darwin || linux

package main

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/charmbracelet/x/ansi"
	"github.com/creack/pty"
	"kipivo-mygo/internal/host"
)

func TestTerminalReviewConflict(t *testing.T) {
	f := terminalApp(t)
	f.connect()
	s := f.interactive()
	s.expect("/ commands")
	s.send("/mode review\r")
	s.expect("Mode · review")
	s.send("review-fixture\r")
	s.expect("/review")
	s.send("/review\r")
	s.expect("y approve")
	name := filepath.Join(f.dir, "sample.txt")
	if err := os.WriteFile(name, []byte("user edited concurrently\n"), 0600); err != nil {
		t.Fatal(err)
	}
	s.send("y")
	s.expect("File changed")
	s.send("/exit\r")
	s.finish()
	if got, err := os.ReadFile(name); err != nil || string(got) != "user edited concurrently\n" {
		t.Error("concurrent edit overwritten")
	}
}

func TestTerminalPendingReviewSpansTurns(t *testing.T) {
	f := terminalApp(t)
	f.connect()
	if err := os.WriteFile(filepath.Join(f.dir, "second.txt"), []byte("original fixture\n"), 0600); err != nil {
		t.Fatal(err)
	}
	s := f.interactive()
	s.expect("/ commands")
	s.send("/mode review\r")
	s.expect("Mode · review")
	for _, name := range []string{"sample.txt", "second.txt"} {
		s.send("review-fixture " + name + "\r")
		s.expect("+++ b/" + name)
		s.expect("/review · /reject")
	}
	s.send("/reject\r")
	s.expect("second.txt · rejected")
	s.send("/review\r")
	s.expect("y approve")
	s.send("y")
	s.expect("sample.txt · applied")
	s.send("/exit\r")
	s.finish()
	for name, want := range map[string]string{"sample.txt": "reviewed fixture\n", "second.txt": "original fixture\n"} {
		if got, err := os.ReadFile(filepath.Join(f.dir, name)); err != nil || string(got) != want {
			t.Errorf("unexpected review result for %s", name)
		}
	}
}

func TestTerminalModelRemovedDuringSession(t *testing.T) {
	f := terminalApp(t)
	f.connect()
	s := f.interactive()
	s.expect("/ commands")
	s.send("first\r")
	s.expect("local-answer")
	before := f.calls.Load()
	other := f.interactive("models", "remove", "Fixture")
	other.expect("[y/N]")
	other.send("y\r")
	other.finish()
	s.send("next\r")
	s.expect("select a model again")
	s.send("/exit\r")
	s.finish()
	if f.calls.Load() != before {
		t.Fatal("contacted a removed model")
	}
}

func TestTerminalUndoUsesLatestTurn(t *testing.T) {
	f := terminalApp(t)
	f.connect()
	s := f.interactive()
	s.expect("/ commands")
	s.send("/mode auto\r")
	s.expect("y approve")
	s.send("y")
	s.expect("Mode · auto")
	file := filepath.Join(f.dir, "sample.txt")
	s.editAndWait()
	if got, err := os.ReadFile(file); err != nil || string(got) != "edited fixture\n" {
		t.Fatal("first edit missing")
	}
	const manual = "original fixture\nmanual note\n"
	if err := os.WriteFile(file, []byte(manual), 0600); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		s.editAndWait()
		if got, err := os.ReadFile(file); err != nil || string(got) != "edited fixture\nmanual note\n" {
			t.Fatal("second edit did not preserve the manual note")
		}
		s.send("/undo\r")
		s.expect("y approve")
		s.send("y")
		s.expect("Undone")
		if got, err := os.ReadFile(file); err != nil || string(got) != manual {
			t.Fatal("undo crossed a turn boundary")
		}
	}
	s.send("/exit\r")
	s.finish()
}

func TestTerminalForegroundService(t *testing.T) {
	f := terminalApp(t)
	f.connect()
	ctx, cancel := context.WithCancel(t.Context())
	cmd := f.command(ctx, "serve")
	if err := cmd.Start(); err != nil {
		cancel()
		t.Fatal(err)
	}
	t.Cleanup(func() {
		cancel()
		if cmd.ProcessState == nil {
			_ = cmd.Wait()
		}
	})
	deadline := time.Now().Add(15 * time.Second)
	for !strings.Contains(f.invoke("", true, "--json", "service"), `"running":true`) {
		if time.Now().After(deadline) {
			t.Fatal("foreground worker did not acquire queue")
		}
		time.Sleep(50 * time.Millisecond)
	}
	if !strings.Contains(f.invoke("", false, "--json", "serve"), "BUSY") {
		t.Error("two foreground workers")
	}
	s := f.interactive("tasks", "add", "read-fixture")
	s.expect("[y/N]")
	s.send("y\r")
	s.finish()
	var runs []host.Task
	if json.Unmarshal([]byte(f.invoke("", true, "--json", "tasks")), &runs) != nil || len(runs) != 1 {
		t.Fatal("missing queued task")
	}
	if !strings.Contains(f.invoke("", true, "--json", "tasks", "wait", runs[0].ID), "tool-success") || f.calls.Load() != 2 {
		t.Fatal("expected a single execution")
	}
	if err := cmd.Process.Signal(os.Interrupt); err != nil {
		t.Fatal(err)
	}
	if err := cmd.Wait(); err != nil {
		t.Fatal(err)
	}
}

func TestTerminalWorktree(t *testing.T) {
	f := terminalApp(t)
	f.connect()
	git, err := exec.LookPath("git")
	if err != nil {
		t.Skip("system Git required for worktree test")
	}
	runGit := func(args ...string) string {
		t.Helper()
		cmd := exec.CommandContext(t.Context(), git, append([]string{"-C", f.dir}, args...)...)
		cmd.Dir = f.dir
		cmd.Env = []string{"HOME=" + f.home, "GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_GLOBAL=" + os.DevNull, "PATH=/usr/bin:/bin"}
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("fixture git %s: %v", args[0], err)
		}
		return string(out)
	}
	runGit("init", "-q", "-b", "main")
	runGit("add", "sample.txt")
	runGit("-c", "user.email=test@example.invalid", "-c", "user.name=Fixture", "commit", "-qm", "base")
	source := filepath.Join(f.dir, "sample.txt")
	if err := os.WriteFile(source, []byte("private edit\n"), 0600); err != nil {
		t.Fatal(err)
	}
	s := f.interactive("tasks", "add", "--worktree", "branch-edit")
	s.expect("[y/N]")
	s.send("y\r")
	s.finish()
	var tasks []host.Task
	if json.Unmarshal([]byte(f.invoke("", true, "--json", "tasks")), &tasks) != nil || len(tasks) != 1 {
		t.Fatal("missing task")
	}
	id := tasks[0].ID
	if out := f.invoke("", true, "--json", "tasks", "wait", id); !strings.Contains(out, `"review"`) {
		t.Fatal("copy unavailable")
	}
	if out := f.invoke("", true, "changes", "--task", id, "sample.txt"); !strings.Contains(out, "+edited fixture") || strings.Contains(out, "private edit") {
		t.Fatal("wrong checkout")
	}
	if got, err := os.ReadFile(source); err != nil || string(got) != "private edit\n" {
		t.Error("source modified")
	}
	if out := f.invoke("", true, "changes", "sample.txt"); !strings.Contains(out, "+private edit") {
		t.Error("foreground preview")
	}
	parent, err := filepath.EvalSymlinks(f.dir)
	if err != nil {
		t.Fatal(err)
	}
	copyPath := filepath.Join(filepath.Dir(parent), ".kipivo-mygo-worktrees", filepath.Base(parent), id)
	if !strings.Contains(runGit("worktree", "list", "--porcelain"), "worktree "+copyPath+"\n") {
		t.Fatal("checkout outside fixture")
	}
	// Simulate the user preserving their changes elsewhere, then removing only
	// the disposable clean checkout. The CLI cannot delete a live checkout.
	runGit("-C", copyPath, "restore", "sample.txt")
	runGit("worktree", "remove", copyPath)
	s = f.interactive("tasks", "release", id)
	s.expect("[y/N]")
	s.send("y\r")
	s.finish()
	if out := f.invoke("", true, "--json", "tasks", "show", id); !strings.Contains(out, `"status":"done"`) {
		t.Error("missing checkout still attached")
	}
}

type terminalSession struct {
	t      *testing.T
	tty    *os.File
	chunks chan string
	log    string
	cmd    *exec.Cmd
}

func (f *terminalFixture) interactive(args ...string) *terminalSession {
	f.t.Helper()
	ctx, cancel := context.WithTimeout(f.t.Context(), 90*time.Second)
	cmd := f.command(ctx, args...)
	tty, err := pty.StartWithSize(cmd, &pty.Winsize{Rows: 28, Cols: 88})
	if err != nil {
		cancel()
		f.t.Fatal(err)
	}
	s := &terminalSession{t: f.t, cmd: cmd, tty: tty, chunks: make(chan string, 64)}
	go func() {
		defer close(s.chunks)
		b := make([]byte, 8192)
		for {
			n, err := tty.Read(b)
			if n > 0 {
				select {
				case s.chunks <- string(b[:n]):
				case <-ctx.Done():
					return
				}
			}
			if err != nil {
				return
			}
		}
	}()
	f.t.Cleanup(func() {
		cancel()
		tty.Close()
		if cmd.ProcessState == nil {
			_ = cmd.Wait()
		}
	})
	return s
}

func (s *terminalSession) send(line string) {
	s.t.Helper()
	if _, err := s.tty.WriteString(line); err != nil {
		s.t.Fatal(err)
	}
}

func (s *terminalSession) editAndWait() {
	s.t.Helper()
	s.send("direct-edit\r")
	// Only the committed scrollback entry ends in a blank line. The live
	// preview may show the same answer while input is still disabled.
	s.expect("tool-success\r\n\r\n")
}

func (s *terminalSession) expect(want string) {
	s.t.Helper()
	timer := time.NewTimer(18 * time.Second)
	defer timer.Stop()
	for {
		if strings.Contains(s.log, "hidden-fixture-key") {
			s.t.Fatal("API key visible in terminal output")
		}
		if i := strings.Index(s.log, want); i >= 0 {
			s.log = s.log[i+len(want):]
			return
		}
		select {
		case data, ok := <-s.chunks:
			if !ok {
				s.t.Fatalf("terminal closed before %q", want)
			}
			s.log += ansi.Strip(data)
		case <-timer.C:
			s.t.Fatalf("terminal timed out before %q", want)
		}
	}
}

func (s *terminalSession) finish() {
	s.t.Helper()
	if err := s.cmd.Wait(); err != nil {
		s.t.Fatal(err)
	}
}

func TestTerminalInteractive(t *testing.T) {
	f := terminalApp(t)
	s := f.interactive()
	s.expect("/connect")
	s.send("/connect\r")
	s.expect("Connection name")
	s.send("Fixture\r")
	s.expect("Model ID")
	s.send("sample\r")
	s.expect("base URL")
	s.send(f.endpoint + "\r")
	s.expect("API key")
	s.send("hidden-fixture-key")
	s.expect("•")
	s.send("\r")
	s.expect("Saved")
	s.send("read-fixture\r")
	s.expect("tool-success")
	s.send("hold-fixture\r")
	s.expect("waiting-for-cancel")
	s.send("\x03")
	s.expect("Stopped")
	s.send("follow-up\r")
	s.expect("local-answer")
	s.send("/mode review\r")
	s.expect("Mode · review")
	s.send("review-fixture\r")
	s.expect("/review")
	s.send("/review\r")
	s.expect("y approve")
	s.send("y")
	s.expect("applied")
	if content, err := os.ReadFile(filepath.Join(f.dir, "sample.txt")); err != nil || string(content) != "reviewed fixture\n" {
		t.Fatal("reviewed changes not applied")
	}
	if err := pty.Setsize(s.tty, &pty.Winsize{Rows: 16, Cols: 40}); err != nil {
		t.Fatal(err)
	}
	s.send("/mode auto\r")
	s.expect("y approve")
	s.send("n")
	s.expect("Not approved")
	s.send("/exit\r")
	s.finish()
}

func TestTerminalUndoAndTasks(t *testing.T) {
	f := terminalApp(t)
	f.connect()
	s := f.interactive()
	s.expect("/ commands")
	s.send("/mode auto\r")
	s.expect("y approve")
	s.send("y")
	s.expect("Mode · auto")
	s.editAndWait()
	if content, err := os.ReadFile(filepath.Join(f.dir, "sample.txt")); err != nil || string(content) != "edited fixture\n" {
		t.Fatal("approved edit missing")
	}
	s.send("/undo\r")
	s.expect("y approve")
	s.send("y")
	s.expect("Undone")
	if content, err := os.ReadFile(filepath.Join(f.dir, "sample.txt")); err != nil || string(content) != "original fixture\n" {
		t.Fatal("undo failed")
	}
	s.send("Every weekday at 9 am read-fixture\r")
	s.expect("Saved as a draft")
	if f.calls.Load() != 2 {
		t.Error("local draft used a model")
	}
	s.send("/draft\r")
	s.expect("y approve")
	s.send("y")
	s.expect("Asia/Shanghai")
	s.send("/exit\r")
	s.finish()

	var plans []host.Routine
	if json.Unmarshal([]byte(f.invoke("", true, "routines", "--json")), &plans) != nil || len(plans) != 1 {
		t.Fatal("plan missing")
	}
	id := plans[0].ID
	// Pause immediately and use a manual run to avoid depending on the clock.
	f.invoke("", true, "routines", "pause", id)
	s = f.interactive("routines", "run", id)
	s.expect("[y/N]")
	s.send("y\r")
	s.finish()
	var runs []host.Task
	if json.Unmarshal([]byte(f.invoke("", true, "routines", "history", id, "--json")), &runs) != nil || len(runs) == 0 {
		t.Fatal("manual run not scheduled")
	}
	answer := f.invoke("", true, "tasks", "wait", runs[0].ID, "--json")
	if !strings.Contains(answer, "tool-success") {
		t.Fatal("missing detached worker result")
	}
	if out := f.invoke("", true, "notifications", "--json"); !strings.Contains(out, `"unread":true`) {
		t.Fatal("unread notification missing")
	}
	f.invoke("", true, "notifications", "read", runs[0].ID)
	if out := f.invoke("", true, "notifications", "--json"); strings.Contains(out, `"unread":true`) {
		t.Fatal("read notification still unread")
	}
	s = f.interactive("routines", "remove", id)
	s.expect("[y/N]")
	s.send("y\r")
	s.finish()
}
