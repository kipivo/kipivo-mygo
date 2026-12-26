package host

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"kipivo-mygo/internal/browser"
)

const toolLimit = 512 << 10
const prefix = "\x1e"

var domainLabel = regexp.MustCompile(`^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$`)

func validDomain(domain string) bool {
	if domain == "" || len(domain) > 253 {
		return false
	}
	for _, s := range strings.Split(domain, ".") {
		if !domainLabel.MatchString(s) {
			return false
		}
	}
	return true
}

func (j job) search(ctx context.Context, mode, pattern string) (string, []byte) {
	if !j.folder.valid() || len(pattern) == 0 || len(pattern) > 2048 || strings.ContainsAny(pattern, "\x00\r\n") {
		return "invalid", nil
	}
	args := []string{"--no-config", "--no-follow", "--no-messages", "--json", "--no-ignore-global", "--no-ignore-parent", "--no-require-git", "--threads=2", "--max-filesize=1M", "--max-count=41", "--regex-size-limit=1M", "--hidden"}
	for _, skip := range []string{".git", ".pi", ".codex", ".agents", ".kipivo", ".kipivo-dev", ".kipivo-mygo", ".env", ".env.*", ".ssh", ".aws", ".npmrc", ".netrc", ".pgpass", "id_rsa", "id_ed25519", "id_ecdsa", "id_dsa", "*.pem", "*.key", "*.p12", "*.pfx", "*.kdbx", "node_modules", "target"} {
		args = append(args, "--iglob", "!"+skip)
	}
	switch mode {
	case "literal":
		args = append(args, "--fixed-strings")
	case "literal-i":
		args = append(args, "--fixed-strings", "--ignore-case")
	case "regex-i":
		args = append(args, "--ignore-case")
	case "regex":
	default:
		return "invalid", nil
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	cmd := command(ctx, j.folder.path, []string{}, j.runtime.RG, append(args, "-f", "-", ".")...)
	data, overflow, err := output(cmd, []byte(pattern), toolLimit)
	if overflow {
		if i := bytes.LastIndexByte(data, '\n'); i >= 0 {
			return "truncated", data[:i]
		}
		return "truncated", nil
	}
	if err != nil && (cmd.ProcessState == nil || cmd.ProcessState.ExitCode() != 1) {
		return "failed", nil
	}
	return "ok", data
}

func (j job) outline(ctx context.Context, rel string) (string, []byte) {
	if rel == "" {
		return "invalid", nil
	}
	return j.structure(ctx, "outline", rel)
}

func (j job) repoMap(ctx context.Context, subdir string) (string, []byte) {
	return j.structure(ctx, "map", subdir)
}

// The two Tree-sitter operations share the same root, deadline and output cap.
func (j job) structure(ctx context.Context, operation, path string) (string, []byte) {
	if !j.folder.valid() || !executable(j.runtime.Core) || len(path) > 1024 || strings.HasPrefix(path, "-") || strings.ContainsAny(path, "\x00\r\n") {
		return "invalid", nil
	}
	args := []string{operation, "--root", j.folder.path}
	switch operation {
	case "outline":
		args = append(args, path)
	case "map":
		if path != "" && path != "." {
			args = append(args, "--path", path)
		}
	default:
		return "invalid", nil
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	cmd := command(ctx, j.folder.path, []string{}, j.runtime.Core, args...)
	data, overflow, err := output(cmd, nil, 64<<10)
	if overflow {
		return "truncated", data
	}
	if err != nil {
		return "failed", nil
	}
	return "ok", data
}

type tools struct {
	job
	session  *browser.Session
	emit     func(Event) error
	proposed bool
}

// The grant, the parsed action and the page's own refs bound what the model
// can do. One session serves a turn and closes with it.
func (t *tools) browser(ctx context.Context, host, body string) (string, []byte) {
	if host != t.rights.browser || !validDomain(host) || !browser.Available() {
		return "denied", nil
	}
	if t.session == nil {
		t.session = &browser.Session{}
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	page, err := t.session.Run(ctx, host, body)
	if errors.Is(err, browser.ErrDenied) {
		return "denied", nil
	}
	if err != nil {
		return "failed", nil
	}
	return "ok", []byte(page)
}

func (t *tools) close() {
	if t.session == nil {
		return
	}
	t.session.Close()
	t.session = nil
}

func (t *tools) change(raw string) (string, []byte) {
	if !t.rights.write || len(raw) > 32768 {
		return "invalid", nil
	}
	var v struct {
		Path        string
		Left, Right []uint32
	}
	if json.Unmarshal([]byte(raw), &v) != nil || !filepath.IsLocal(v.Path) || len(v.Path) > 4096 || strings.ContainsAny(v.Path, "\r\n\t\x00") {
		return "invalid", nil
	}
	added, removed, counted := t.diff.Changes(v.Left, v.Right)
	if t.emit(Event{Type: "change", Text: v.Path, Added: added, Removed: removed, Counted: counted}) != nil {
		return "cancelled", nil
	}
	return "ok", nil
}

// Requests and responses use a record separator to keep tool output separate
// from chat messages and the renderer. Only one request may be outstanding.
func (t *tools) handle(ctx context.Context, line string) (string, error) {
	id, body, ok := strings.Cut(strings.TrimPrefix(line, prefix), "\t")
	n, err := strconv.ParseUint(id, 10, 32)
	if !ok || err != nil || n == 0 {
		return "", errWorker
	}
	if body == "cancel" {
		return "", nil
	}
	args := strings.SplitN(body, "\t", 3)
	if len(args) != 3 {
		return "", errWorker
	}
	status := "invalid"
	var data []byte
	if ctx.Err() != nil {
		status = "cancelled"
	} else {
		switch args[0] {
		case "propose_task":
			if args[1] == "" {
				status = t.proposeTask(args[2])
			}
		case "check_checkout":
			if t.task == nil || !t.background || !t.rights.write || args[1] != "" || args[2] != "" {
				return "", errWorker
			}
			if err := t.checkTaskCheckout(ctx); err != nil {
				return "", err
			}
			status = "ok"
		case "search":
			status, data = t.search(ctx, args[1], args[2])
		case "outline":
			status, data = t.outline(ctx, args[2])
		case "map":
			status, data = t.repoMap(ctx, args[2])
		case "browser":
			status, data = t.browser(ctx, args[1], args[2])
		case "web_search":
			status, data = t.webSearch(ctx, args[2])
		case "change":
			status, data = t.change(args[2])
		case "write":
			status, data = t.write(ctx, args[2])
			switch status {
			case "changed":
				return "", errWorktreeChanged
			case "unrecorded":
				return "", errStore
			}
		case "close":
			t.close()
			status = "ok"
		}
	}
	raw := strings.ReplaceAll(strings.ReplaceAll(string(data), "\r", ""), "\n", prefix)
	return prefix + id + "\t" + status + "\t" + raw + "\n", nil
}
