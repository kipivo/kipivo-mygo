package host

import (
	"bytes"
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/pmezard/go-difflib/difflib"
)

var (
	errGit      = errors.New("GIT_UNAVAILABLE")
	errFile     = errors.New("FILE_UNAVAILABLE")
	errPatch    = errors.New("PATCH_INVALID")
	errConflict = errors.New("PATCH_CHANGED")
)

const maxView = 256 << 10

type Change struct {
	Path  string `json:"path"`
	Index string `json:"index"`
	Work  string `json:"work"`
}
type Changes struct {
	Files []Change `json:"files"`
	More  bool     `json:"more"`
}
type Comparison struct {
	Patch  string `json:"patch"`
	Path   string `json:"path"`
	Before string `json:"before"`
	After  string `json:"after"`
	Diff   string `json:"diff"`
	Stamp  string `json:"stamp"`
}

func reviewable(name string) bool {
	if !utf8.ValidString(name) || len(name) > 1024 || !filepath.IsLocal(name) || filepath.ToSlash(filepath.Clean(name)) != name || strings.ContainsAny(name, "\\:\r\n\t\x00") {
		return false
	}
	for _, part := range strings.Split(strings.ToLower(name), "/") {
		if strings.HasPrefix(part, ".") || strings.HasSuffix(part, " ") || strings.HasSuffix(part, ".") {
			return false
		}
		switch part {
		case "node_modules", "target", "dist", "vendor", "id_rsa", "id_ecdsa", "id_dsa", "id_ed25519":
			return false
		}
		switch filepath.Ext(part) {
		case ".pem", ".key", ".pfx", ".p12", ".kdbx":
			return false
		}
	}
	return true
}
func readable(data []byte) bool {
	return len(data) <= maxView && utf8.Valid(data) && !bytes.ContainsRune(data, 0) && bytes.Count(data, []byte("\n")) <= 3500
}

// Walk each path component under a pinned directory and reject links before
// opening the regular file. Keep the parent handle for the final rename.
func openParent(folder identity, name string) (*os.Root, error) {
	if !folder.valid() || !reviewable(name) {
		return nil, errFile
	}
	r, err := os.OpenRoot(folder.path)
	if err != nil {
		return nil, errFile
	}
	info, err := r.Stat(".")
	if err != nil || !os.SameFile(info, folder.info) {
		r.Close()
		return nil, errProject
	}
	parts := strings.Split(name, "/")
	for _, part := range parts[:len(parts)-1] {
		info, err := r.Lstat(part)
		if err != nil || !info.IsDir() {
			r.Close()
			return nil, errFile
		}
		next, err := r.OpenRoot(part)
		r.Close()
		if err != nil {
			return nil, errFile
		}
		inside, err := next.Stat(".")
		if err != nil || !os.SameFile(inside, info) {
			next.Close()
			return nil, errFile
		}
		r = next
	}
	return r, nil
}
func readLocal(root *os.Root, name string) ([]byte, os.FileInfo, error) {
	f, err := openProjectFile(root, filepath.Base(name))
	if err != nil {
		return nil, nil, errFile
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() || !singleLink(f, info) || info.Size() > maxView {
		return nil, nil, errFile
	}
	b, err := io.ReadAll(io.LimitReader(f, maxView+1))
	if err != nil || !readable(b) {
		return nil, nil, errFile
	}
	return b, info, nil
}
func diffLines(text string) []string {
	if text == "" {
		return nil
	}
	out := strings.SplitAfter(text, "\n")
	if out[len(out)-1] == "" {
		return out[:len(out)-1]
	}
	out[len(out)-1] += "\n\\ No newline at end of file\n"
	return out
}
func compare(name string, old, new []byte) (Comparison, error) {
	if !reviewable(name) || !readable(old) || !readable(new) {
		return Comparison{}, errFile
	}
	a, b := string(old), string(new)
	diff, err := difflib.GetUnifiedDiffString(difflib.UnifiedDiff{
		A: diffLines(a), B: diffLines(b), FromFile: "a/" + name, ToFile: "b/" + name, Context: 3,
	})
	if err != nil {
		return Comparison{}, errFile
	}
	return Comparison{Path: name, Before: a, After: b, Diff: diff}, nil
}
func gitRead(ctx context.Context, dir string, limit int, args ...string) ([]byte, error) {
	git := gitPath()
	if git == "" {
		return nil, errGit
	}
	argv := []string{"--no-pager", "--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=" + os.DevNull, "-c", "submodule.recurse=false"}
	cmd := command(ctx, dir, []string{"PATH=" + filepath.Dir(git), "HOME=/var/empty", "GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_GLOBAL=" + os.DevNull, "GIT_TERMINAL_PROMPT=0", "GIT_NO_LAZY_FETCH=1", "LC_ALL=C"}, git, append(argv, args...)...)
	data, overflow, err := output(cmd, nil, limit)
	if overflow {
		return nil, errFile
	}
	if err != nil {
		return nil, errGit
	}
	return data, nil
}
func changedFiles(ctx context.Context, folder identity) (Changes, error) {
	var list = Changes{Files: []Change{}}
	if !folder.valid() {
		return list, errProject
	}
	root, err := gitRead(ctx, folder.path, 8192, "rev-parse", "--show-toplevel")
	if err != nil || filepath.FromSlash(strings.TrimSpace(string(root))) != folder.path {
		return list, errGit
	}
	data, err := gitRead(ctx, folder.path, 4<<20, "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all", "--ignore-submodules=all")
	if err != nil {
		return list, err
	}
	for _, entry := range bytes.Split(data, []byte{0}) {
		if len(entry) < 4 || entry[2] != ' ' {
			continue
		}
		name := string(entry[3:])
		if !reviewable(name) {
			continue
		}
		if len(list.Files) >= 300 {
			list.More = true
			break
		}
		list.Files = append(list.Files, Change{name, string(entry[0]), string(entry[1])})
	}
	return list, nil
}

// Git and diff generation may outlive a project switch. Discard the result
// if either the directory on disk or the workspace revision changed.
func readProject[T any](h *Host, rev int, read func(identity) (T, error)) (T, error) {
	var zero T
	folder, err := h.projectAt(rev)
	if err != nil {
		return zero, err
	}
	result, err := read(folder)
	if err != nil {
		return zero, err
	}
	if !folder.valid() {
		return zero, errProject
	}
	if _, err := h.projectAt(rev); err != nil {
		return zero, err
	}
	return result, nil
}

func (h *Host) Changes(ctx context.Context, rev int) (Changes, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	return readProject(h, rev, func(folder identity) (Changes, error) {
		return changedFiles(ctx, folder)
	})
}

func (h *Host) Inspect(ctx context.Context, rev int, name string) (Comparison, error) {
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	return readProject(h, rev, func(folder identity) (Comparison, error) {
		return inspectFile(ctx, folder, name)
	})
}

func inspectFile(ctx context.Context, folder identity, name string) (Comparison, error) {
	list, err := changedFiles(ctx, folder)
	if err != nil {
		return Comparison{}, err
	}
	for _, c := range list.Files {
		if c.Path != name {
			continue
		}
		var old, new []byte
		if c.Index != "?" && c.Index != "A" {
			old, err = gitRead(ctx, folder.path, maxView, "cat-file", "blob", "HEAD:"+name)
			if err != nil {
				return Comparison{}, errFile
			}
		}
		if c.Work != "D" && c.Index != "D" {
			root, err := openParent(folder, name)
			if err != nil {
				return Comparison{}, err
			}
			defer root.Close()
			new, _, err = readLocal(root, name)
			if err != nil {
				return Comparison{}, err
			}
		}
		return compare(name, old, new)
	}
	return Comparison{}, errFile
}
