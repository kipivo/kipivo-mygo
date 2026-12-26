package host

import (
	"context"
	"slices"
	"strings"
)

// Only the worker's own newly created paths and their latest hashes are
// persisted. Never enumerate ignored directories or expose the hash to the UI.
const maxTaskOutputs = 128

func (j job) recordTaskOutput(name, hash string) error {
	store, err := j.runtime.taskStore()
	if err != nil {
		return err
	}
	t := j.task
	return store.edit(func(q *queue) (bool, error) {
		i := q.index(t.Owner, t.ID)
		if i < 0 {
			return false, errGone
		}
		item := &q.Items[i]
		// A cancellation can race with a completed write. Save the receipt
		// even while the worker is stopping so the result remains reviewable.
		if !item.inFlight() || !item.attached() || item.Checkout != t.Checkout ||
			item.projectRef != t.projectRef || *item.Worktree != *t.Worktree {
			return false, errGone
		}
		if item.Outputs == nil {
			item.Outputs = make(map[string]string)
		}
		item.Outputs[name] = hash
		if !item.validWorktree() {
			return false, errLimit
		}
		t.Outputs = item.Outputs
		return true, nil
	})
}

func (r Runtime) taskPage(ctx context.Context, dir identity, t savedTask) (Changes, error) {
	data, err := r.gitRead(ctx, dir, "")
	if err != nil {
		return Changes{}, err
	}
	page, err := parseChanges(data)
	if err != nil || len(t.Outputs) == 0 {
		return page, err
	}
	var names []string
	for name := range t.Outputs {
		if !slices.ContainsFunc(page.Files, func(f Change) bool { return f.Path == name }) {
			names = append(names, name)
		}
	}
	if len(names) == 0 {
		return page, nil
	}
	slices.Sort(names)
	root, err := t.resolveProject(r.Profile)
	if err != nil {
		return Changes{}, err
	}
	input := []byte(strings.Join(names, "\x00") + "\x00")
	cmd := command(ctx, root.path, []string{}, r.Core, "git-task", "--root", root.path, dir.path, t.ID, "--outputs")
	raw, large, err := output(cmd, input, len(input))
	if err != nil || large || !root.valid() || !dir.valid() {
		return Changes{}, errWorktreeMissing
	}
	// The response must be an ordered subset of the requested paths. Put
	// these outputs before the usual cap so they cannot be hidden by Git.
	var ignored []Change
	for rest := string(raw); rest != ""; {
		name, tail, ok := strings.Cut(rest, "\x00")
		i, found := slices.BinarySearch(names, name)
		if !ok || !found {
			return Changes{}, errFile
		}
		ignored = append(ignored, Change{Path: name, Index: "?", Work: "?", IgnoredOutput: true})
		names, rest = names[i+1:], tail
	}
	if len(ignored) != 0 {
		page.Files = append(ignored, page.Files...)
		if len(page.Files) > maxChanges {
			page.Files, page.More = page.Files[:maxChanges], true
		}
	}
	return page, nil
}

func inspectTaskOutput(dir identity, name, expected string) (Comparison, error) {
	parent, err := openParent(dir, name)
	if err != nil {
		return Comparison{}, err
	}
	defer parent.Close()
	current, _, err := readLocal(parent, name)
	if err != nil || fingerprint(current) != expected {
		return Comparison{}, errConflict
	}
	return compare(name, nil, current)
}
