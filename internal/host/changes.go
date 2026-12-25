package host

import (
	"bytes"
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"kipivo-mygo/internal/diff"
)

var (
	errGit      = errors.New("GIT_UNAVAILABLE")
	errFile     = errors.New("FILE_UNAVAILABLE")
	errPatch    = errors.New("PATCH_INVALID")
	errConflict = errors.New("PATCH_CHANGED")
)

const (
	maxView       = 256 << 10
	maxChanges    = 300
	maxReviewPath = 1024
)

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
	if !utf8.ValidString(name) || len(name) > maxReviewPath || !filepath.IsLocal(name) || filepath.ToSlash(filepath.Clean(name)) != name || strings.ContainsAny(name, "\\:\r\n\t\x00") {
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

func compare(name string, old, new []byte) (Comparison, error) {
	if !reviewable(name) || !readable(old) || !readable(new) {
		return Comparison{}, errFile
	}
	a, b := string(old), string(new)
	return Comparison{Path: name, Before: a, After: b, Diff: diff.Unified(name, a, b)}, nil
}

// Run one bundled helper per request, with no inherited Git environment.
// The host retains directory identity, cancellation and output limits.
func (r Runtime) gitRead(ctx context.Context, folder identity, name string) ([]byte, error) {
	if !executable(r.Core) {
		return nil, errRuntime
	}
	args := []string{"git-status", "--root", folder.path}
	limit := maxChanges*(maxReviewPath+4) + 1
	failure := errGit
	if name != "" {
		args = []string{"git-inspect", "--root", folder.path, name}
		limit = len("worktree\x00") + maxView
		failure = errFile
	}
	cmd := command(ctx, folder.path, []string{}, r.Core, args...)
	data, overflow, err := output(cmd, nil, limit)
	if err != nil || overflow {
		return nil, failure
	}
	return data, nil
}

// Each record is XY, a space, the UTF-8 path and a NUL. A final empty
// record after a full page indicates at least one more eligible change.
func parseChanges(data []byte) (Changes, error) {
	list := Changes{Files: []Change{}}
	for len(data) != 0 {
		entry, rest, ok := bytes.Cut(data, []byte{0})
		if len(list.Files) == maxChanges && ok && len(entry) == 0 && len(rest) == 0 {
			list.More = true
			break
		}
		if !ok || len(list.Files) == maxChanges || len(entry) < 4 || entry[2] != ' ' ||
			!validStatus(entry[0], entry[1]) || !reviewable(string(entry[3:])) {
			return Changes{}, errGit
		}
		list.Files = append(list.Files, Change{string(entry[3:]), string(entry[0]), string(entry[1])})
		data = rest
	}
	return list, nil
}

func validStatus(index, work byte) bool {
	switch string([]byte{index, work}) {
	case "??", "D?", " A", "DD", "AU", "UD", "UA", "DU", "AA", "UU":
		return true
	}
	return (index != ' ' || work != ' ') &&
		strings.ContainsRune(" AMDT", rune(index)) && strings.ContainsRune(" MDT", rune(work))
}

// Git and diff generation may outlive a project switch. Discard the result
// if either the directory on disk or the workspace revision changed.
func readProject[T any](h *Host, rev int, read func(identity) (T, error)) (T, error) {
	var zero T
	folder, err := h.projectAt(rev)
	if err != nil {
		return zero, err
	}
	if !folder.valid() {
		return zero, errProject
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
	list, err := readProject(h, rev, func(folder identity) (Changes, error) {
		data, err := h.runtime.gitRead(ctx, folder, "")
		if err != nil {
			return Changes{}, err
		}
		return parseChanges(data)
	})
	if err != nil {
		return Changes{}, err
	}
	paths := make([]string, len(list.Files))
	for i, file := range list.Files {
		paths[i] = file.Path
	}
	if err := h.lockRevision(rev); err != nil {
		return Changes{}, err
	}
	h.gitPaths = paths
	h.mu.Unlock()
	return list, nil
}

// A preview must belong to the last bounded page for this workspace. A
// direct request before the panel opens must pass the same listing check.
func (h *Host) checkListed(ctx context.Context, rev int, name string) error {
	if err := h.lockRevision(rev); err != nil {
		return err
	}
	paths := h.gitPaths
	h.mu.Unlock()
	if paths == nil {
		list, err := h.Changes(ctx, rev)
		if err != nil {
			return err
		}
		for _, file := range list.Files {
			if file.Path == name {
				return nil
			}
		}
	} else if slices.Contains(paths, name) {
		return nil
	}
	return errFile
}

func (h *Host) Inspect(ctx context.Context, rev int, name string) (Comparison, error) {
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	if !reviewable(name) {
		return Comparison{}, errFile
	}
	if err := h.checkListed(ctx, rev, name); err != nil {
		return Comparison{}, err
	}
	return readProject(h, rev, func(folder identity) (Comparison, error) {
		data, err := h.runtime.gitRead(ctx, folder, name)
		if err != nil {
			return Comparison{}, err
		}
		source, old, ok := bytes.Cut(data, []byte{0})
		if !ok {
			return Comparison{}, errFile
		}
		switch string(source) {
		case "deleted":
			return compare(name, old, nil)
		case "worktree":
			root, err := openParent(folder, name)
			if err != nil {
				return Comparison{}, err
			}
			defer root.Close()
			current, _, err := readLocal(root, name)
			if err != nil {
				return Comparison{}, err
			}
			return compare(name, old, current)
		default:
			return Comparison{}, errFile
		}
	})
}
