package host

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"syscall"
	"time"

	"github.com/creack/pty"
	"golang.org/x/sys/unix"
)

var errTerminal = errors.New("TERMINAL_FAILED")

type TerminalRequest struct {
	Action   string `json:"action"`
	ID       string `json:"id"`
	Revision int    `json:"revision"`
	Locale   string `json:"locale"`
	Data     string `json:"data"`
	Cols     int    `json:"cols"`
	Rows     int    `json:"rows"`
}
type TerminalReply struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	Data  string `json:"data"`
	Ended bool   `json:"ended"`
}

type terminalManager struct {
	mu   sync.Mutex
	tabs map[string]*shell
}
type shell struct {
	pt           *os.File
	cmd          *exec.Cmd
	scratch      string
	data         chan []byte
	closed, done chan struct{}
	writes       sync.Mutex
	once         sync.Once
}

func randomID() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic("random source unavailable")
	}
	return hex.EncodeToString(b[:])
}
func (req TerminalRequest) size() *pty.Winsize {
	return &pty.Winsize{Cols: uint16(max(2, min(500, req.Cols))), Rows: uint16(max(2, min(250, req.Rows)))}
}
func (s *shell) read() {
	defer close(s.data)
	for {
		b := make([]byte, 16384)
		n, err := s.pt.Read(b)
		if n > 0 {
			select {
			case s.data <- b[:n]:
			case <-s.closed:
				return
			}
		}
		if err != nil {
			return
		}
	}
}
func (s *shell) close() {
	s.once.Do(func() {
		close(s.closed)
		_ = s.pt.Close()
		select {
		case <-s.done:
		default:
			_ = s.cmd.Process.Signal(syscall.SIGHUP)
			select {
			case <-s.done:
			case <-time.After(400 * time.Millisecond):
				_ = s.cmd.Process.Kill()
				<-s.done
			}
		}
		// Never recursively delete a directory in which a user could have created files.
		if s.scratch != "" {
			_ = os.Remove(s.scratch)
		}
	})
}
func (hub *terminalManager) reset() {
	hub.mu.Lock()
	tabs := hub.tabs
	hub.tabs = nil
	hub.mu.Unlock()
	for _, s := range tabs {
		s.close()
	}
}

func (hub *terminalManager) full() bool {
	hub.mu.Lock()
	defer hub.mu.Unlock()
	return len(hub.tabs) >= 4
}

type shellSpec struct {
	dir, scratch, program string
	size                  *pty.Winsize
}

func prepareShell(folder identity, r TerminalRequest) (shellSpec, error) {
	spec := shellSpec{dir: folder.path, size: r.size(), program: "/bin/zsh"}
	switch program := os.Getenv("SHELL"); program {
	case "/bin/sh", "/bin/bash", "/bin/zsh":
		spec.program = program
	}
	if spec.dir == "" {
		dir, err := os.MkdirTemp("", "kipivo-shell-")
		if err != nil {
			return shellSpec{}, errTerminal
		}
		spec.dir, spec.scratch = dir, dir
	} else if !folder.valid() {
		return shellSpec{}, errProject
	}
	return spec, nil
}

func (h *Host) newShell(ctx context.Context, r TerminalRequest) (TerminalReply, error) {
	folder, err := h.projectAt(r.Revision)
	if err != nil {
		return TerminalReply{}, err
	}
	if h.terminals.full() {
		return TerminalReply{}, errLimit
	}
	spec, err := prepareShell(folder, r)
	if err != nil {
		return TerminalReply{}, err
	}
	var reply TerminalReply
	if !h.dialogs.Confirm(ctx, "shell", r.Locale, spec.dir, spec.program) {
		err = errAccess
	} else {
		reply, err = h.startShell(ctx, r.Revision, spec)
	}
	if err != nil && spec.scratch != "" {
		_ = os.Remove(spec.scratch)
	}
	return reply, err
}

func (h *Host) startShell(ctx context.Context, rev int, spec shellSpec) (TerminalReply, error) {
	if err := h.lockRevision(rev); err != nil {
		return TerminalReply{}, err
	}
	defer h.mu.Unlock()
	if ctx.Err() != nil || (spec.scratch == "" && !h.space.folder.valid()) {
		return TerminalReply{}, errGone
	}
	return h.terminals.start(spec)
}

func (spec shellSpec) command() *exec.Cmd {
	program, dir := spec.program, spec.dir
	cmd := exec.Command(program, "-i")
	cmd.Dir = dir
	cmd.Env = []string{"SHELL=" + program, "TERM=xterm-256color", "COLORTERM=truecolor", "TERM_PROGRAM=Kipivo", "LANG=en_US.UTF-8"}
	for _, name := range []string{"HOME", "PATH", "USER", "LOGNAME", "TMPDIR", "SSH_AUTH_SOCK"} {
		if value, ok := os.LookupEnv(name); ok {
			cmd.Env = append(cmd.Env, name+"="+value)
		}
	}
	return cmd
}

// The host has revalidated the original revision. Serialize registration with
// account resets and recheck capacity after the asynchronous prompt.
func (hub *terminalManager) start(spec shellSpec) (TerminalReply, error) {
	if hub.full() {
		return TerminalReply{}, errLimit
	}
	s, err := spec.launch()
	if err != nil {
		return TerminalReply{}, err
	}
	id := randomID()
	hub.mu.Lock()
	if hub.tabs == nil {
		hub.tabs = make(map[string]*shell)
	}
	hub.tabs[id] = s
	hub.mu.Unlock()
	return TerminalReply{ID: id, Title: filepath.Base(spec.program) + " · " + filepath.Base(spec.dir)}, nil
}

func (spec shellSpec) launch() (*shell, error) {
	cmd := spec.command()
	pt, err := pty.StartWithSize(cmd, spec.size)
	if err != nil {
		return nil, errTerminal
	}
	// Use the Go poller so closing the master unblocks an idle read or a slow write.
	fd, err := syscall.Dup(int(pt.Fd()))
	if err == nil {
		syscall.CloseOnExec(fd)
		err = syscall.SetNonblock(fd, true)
	}
	_ = pt.Close()
	if err != nil {
		if fd >= 0 {
			_ = syscall.Close(fd)
		}
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		return nil, errTerminal
	}
	s := &shell{pt: os.NewFile(uintptr(fd), "pty"), cmd: cmd, scratch: spec.scratch, data: make(chan []byte, 32), closed: make(chan struct{}), done: make(chan struct{})}
	go s.read()
	go func() { _ = cmd.Wait(); close(s.done) }()
	return s, nil
}

// Terminal handles are issued exclusively to the UI, never to an agent.
func (h *Host) Terminal(ctx context.Context, r TerminalRequest) (TerminalReply, error) {
	if r.Action == "open" {
		return h.newShell(ctx, r)
	}
	return h.terminals.handle(ctx, r)
}
func (hub *terminalManager) handle(ctx context.Context, r TerminalRequest) (TerminalReply, error) {
	hub.mu.Lock()
	s := hub.tabs[r.ID]
	if r.Action == "close" {
		delete(hub.tabs, r.ID)
	}
	hub.mu.Unlock()
	if s == nil {
		return TerminalReply{}, errGone
	}
	switch r.Action {
	case "read":
		return s.poll(ctx)
	case "write":
		return TerminalReply{}, s.write(r.Data)
	case "resize":
		return TerminalReply{}, s.resize(r.size())
	case "close":
		s.close()
		return TerminalReply{}, nil
	default:
		return TerminalReply{}, errInvalid
	}
}

func (s *shell) poll(ctx context.Context) (TerminalReply, error) {
	select {
	case <-ctx.Done():
		return TerminalReply{}, errGone
	case <-time.After(time.Second):
		return TerminalReply{}, nil
	case <-s.closed:
		return TerminalReply{Ended: true}, nil
	case b, ok := <-s.data:
		return TerminalReply{Ended: !ok, Data: base64.StdEncoding.EncodeToString(b)}, nil
	}
}

func (s *shell) write(data string) error {
	if len(data) > 65536 {
		return errLimit
	}
	s.writes.Lock()
	defer s.writes.Unlock()
	if _, err := s.pt.WriteString(data); err != nil {
		return errTerminal
	}
	return nil
}

func (s *shell) resize(size *pty.Winsize) error {
	// Use SyscallConn instead of Fd so the master stays nonblocking.
	raw, err := s.pt.SyscallConn()
	if err != nil {
		return errTerminal
	}
	var resizeErr error
	err = raw.Control(func(fd uintptr) {
		resizeErr = unix.IoctlSetWinsize(int(fd), unix.TIOCSWINSZ, &unix.Winsize{Col: size.Cols, Row: size.Rows})
	})
	if err != nil || resizeErr != nil {
		return errTerminal
	}
	return nil
}
