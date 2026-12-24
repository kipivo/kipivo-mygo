// Package host owns desktop permissions, chat state and all native processes.
// Only the named operations of the desktop bridge are exposed to the page.
package host

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"kipivo-mygo/internal/agent"
)

var (
	errAccess  = errors.New("ACCESS_REQUIRED")
	errBusy    = errors.New("BUSY")
	errGone    = errors.New("SESSION_CHANGED")
	errProject = errors.New("PROJECT_UNAVAILABLE")
	errConfig  = errors.New("KIPIVO_CONFIG")
	errInvalid = errors.New("INVALID_INPUT")
	errStopped = agent.ErrStopped
	errCLI     = agent.ErrCLI
	errLimit   = agent.ErrLimit
	errACP     = errors.New("ACP_FAILED")
	errWorker  = agent.ErrWorker
	errRuntime = errors.New("RUNTIME_MISSING")
)

// The release linker sets the public login origin. Development uses the local web server.
var packagedSite string

type Runtime struct {
	Site                                                 string
	Node, Worker, RG, Core, Profile, External, Codex, Pi string
}

func Discover() (Runtime, error) {
	exe, err := os.Executable()
	if err != nil {
		return Runtime{}, errRuntime
	}
	home, err := os.UserHomeDir()
	if err != nil || !filepath.IsAbs(home) {
		return Runtime{}, errRuntime
	}
	contents := filepath.Dir(filepath.Dir(exe))
	var r Runtime
	if filepath.Base(contents) == "Contents" && filepath.Base(filepath.Dir(exe)) == "MacOS" {
		r = Bundle(filepath.Dir(contents))
		r.Profile = filepath.Join(home, ".kipivo-mygo", "desktop")
		r.Site = siteOrigin(packagedSite, false)
	} else {
		dir, err := os.Getwd()
		if err != nil {
			return r, errRuntime
		}
		r = runtimeTools(filepath.Join(dir, ".cache", "runtime"))
		r.Worker = filepath.Join(dir, ".cache", "worker", "agent.mjs")
		r.Profile = filepath.Join(home, ".kipivo-mygo", "development")
		r.Site = "http://127.0.0.1:3100"
	}
	if site := os.Getenv("APP_URL"); site != "" {
		r.Site = site
	}
	r.External = os.Getenv("KIPIVO_ACP_BIN")
	r.Codex = os.Getenv("KIPIVO_CODEX_BIN")
	r.Pi = os.Getenv("KIPIVO_PI_BIN")
	return r, nil
}

func runtimeTools(dir string) Runtime {
	return Runtime{
		Node: filepath.Join(dir, "node"),
		RG:   filepath.Join(dir, "rg"),
		Core: filepath.Join(dir, "kipivo-core"),
	}
}

// Bundle resolves private helpers relative to a relocated macOS application.
func Bundle(path string) Runtime {
	contents := filepath.Join(path, "Contents")
	r := runtimeTools(filepath.Join(contents, "Helpers"))
	r.Worker = filepath.Join(contents, "Resources", "agent.mjs")
	return r
}

func ensureProfile(path string) error {
	if !filepath.IsAbs(path) {
		return errConfig
	}
	for _, dir := range []string{filepath.Dir(path), path} {
		if err := os.Mkdir(dir, 0700); err != nil && !errors.Is(err, os.ErrExist) {
			return errConfig
		}
		info, err := os.Lstat(dir)
		if err != nil || !info.IsDir() || info.Mode().Perm()&0077 != 0 || info.Sys().(*syscall.Stat_t).Uid != uint32(os.Geteuid()) {
			return errConfig
		}
	}
	return nil
}

func executable(path string) bool {
	if !filepath.IsAbs(path) {
		return false
	}
	info, err := os.Lstat(path)
	return err == nil && info.Mode().IsRegular() && info.Mode().Perm()&0111 != 0
}

type identity struct {
	path string
	info os.FileInfo
}

func (i identity) valid() bool {
	p, err := filepath.EvalSymlinks(i.path)
	if err != nil || p != i.path || i.info == nil {
		return false
	}
	info, err := os.Stat(p)
	return err == nil && os.SameFile(info, i.info)
}
func external(path string) identity {
	if !filepath.IsAbs(path) {
		return identity{}
	}
	p, err := filepath.EvalSymlinks(path)
	if err != nil || !executable(p) {
		return identity{}
	}
	info, err := os.Stat(p)
	if err != nil {
		return identity{}
	}
	return identity{p, info}
}
func project(path, profile string) (identity, error) {
	if !filepath.IsAbs(path) {
		return identity{}, errProject
	}
	root, err := filepath.EvalSymlinks(path)
	if err != nil || root == "/" || strings.ContainsAny(root, "\r\n\t") {
		return identity{}, errProject
	}
	profileRoot, err := filepath.EvalSymlinks(filepath.Dir(profile))
	if err != nil {
		return identity{}, errProject
	}
	a, b := strings.ToLower(root)+"/", strings.ToLower(profileRoot)+"/"
	if strings.HasPrefix(a, b) || strings.HasPrefix(b, a) {
		return identity{}, errProject
	}
	for _, part := range strings.Split(a, "/") {
		switch part {
		case ".kipivo", ".kipivo-dev", ".kipivo-mygo", ".pi", ".git", ".codex", ".ssh", ".aws", ".agents", ".env":
			return identity{}, errProject
		}
	}
	info, err := os.Stat(root)
	if err != nil || !info.IsDir() {
		return identity{}, errProject
	}
	return identity{root, info}, nil
}

// Reject excess output at the reader. A noisy child cannot grow a buffer
// indefinitely or keep the app blocked writing diagnostics.
type bounded struct {
	bytes.Buffer
	limit    int
	overflow bool
}

func (b *bounded) Write(p []byte) (int, error) {
	remaining := b.limit - b.Len()
	if len(p) > remaining {
		b.overflow = true
		if remaining > 0 {
			_, _ = b.Buffer.Write(p[:remaining])
		}
		return remaining, io.ErrShortBuffer
	}
	return b.Buffer.Write(p)
}

// Hide bytes.Buffer.ReadFrom so os/exec's copy always calls the bounded Write.
type writerOnly struct{ io.Writer }

func command(ctx context.Context, dir string, env []string, bin string, args ...string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, bin, args...)
	cmd.Dir = dir
	cmd.Env = env
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error {
		err := syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
		if err == syscall.ESRCH {
			return os.ErrProcessDone
		}
		return err
	}
	cmd.WaitDelay = 2 * time.Second
	return cmd
}
func output(cmd *exec.Cmd, input []byte, limit int) ([]byte, bool, error) {
	out := &bounded{limit: limit}
	cmd.Stdout = writerOnly{out}
	cmd.Stdin = bytes.NewReader(input)
	err := cmd.Run()
	return out.Bytes(), out.overflow, err
}

type Profile struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	Model         string `json:"model"`
	BaseURL       string `json:"baseUrl"`
	ContextWindow int    `json:"contextWindow"`
	HasKey        bool   `json:"hasKey"`
}
type ProviderInput struct {
	Type          string `json:"type"`
	ID            string `json:"id,omitempty"`
	Name          string `json:"name"`
	Model         string `json:"model"`
	BaseURL       string `json:"baseUrl"`
	ContextWindow int    `json:"contextWindow"`
	Key           string `json:"apiKey"`
}

func (r Runtime) config(ctx context.Context, input ProviderInput) ([]Profile, error) {
	if err := ensureProfile(r.Profile); err != nil {
		return nil, err
	}
	if !executable(r.Node) {
		return nil, errRuntime
	}
	if info, err := os.Lstat(r.Worker); err != nil || !info.Mode().IsRegular() {
		return nil, errRuntime
	}
	request, err := json.Marshal(input)
	if err != nil || len(request) > 16384 {
		return nil, errInvalid
	}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	cmd := command(ctx, r.Profile, []string{"HOME=" + r.Profile}, r.Node, r.Worker, "settings", r.Profile)
	data, large, err := output(cmd, request, 128<<10)
	var profiles []Profile
	if large || err != nil || json.Unmarshal(data, &profiles) != nil || profiles == nil {
		return nil, errConfig
	}
	return profiles, nil
}
