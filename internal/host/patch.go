package host

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/bluekeyes/go-gitdiff/gitdiff"
)

type Proposal struct {
	Path   string `json:"path"`
	Status string `json:"status"`
}
type PatchRequest struct {
	Message  int    `json:"message"`
	Proposal int    `json:"proposal"`
	Text     string `json:"text"`
	Stamp    string `json:"stamp"`
	Locale   string `json:"locale"`
	Reject   bool   `json:"reject"`
}

const patchInstruction = "\n\nPropose edits only. Return a fenced diff block for each existing project text file, with one unified diff per block, --- a/path and +++ b/path headers, accurate @@ line numbers and context. Do not edit files directly. Do not create, rename or delete files."

var diffFence = regexp.MustCompile("(?ims)^```(?:diff|patch)[ \\t]*\\r?\\n(.*?)^```[ \\t]*\\r?$")

func parsePatch(text string) (*gitdiff.File, error) {
	if len(text) > 128<<10 || strings.Contains(text, "GIT binary patch") || strings.ContainsRune(text, 0) || strings.Count(text, "\n") > 3500 {
		return nil, errPatch
	}
	text = strings.ReplaceAll(text, "\r\n", "\n")
	if !strings.HasSuffix(text, "\n") {
		text += "\n"
	}
	if !strings.HasPrefix(text, "--- a/") && !strings.HasPrefix(text, "diff --git a/") {
		return nil, errPatch
	}
	// Check the original names before the parser strips or normalizes prefixes.
	lines := strings.SplitN(text, "\n", 6)
	idx := 0
	if strings.HasPrefix(lines[0], "diff --git ") {
		idx++
		if len(lines) > 1 && strings.HasPrefix(lines[1], "index ") {
			idx++
		}
	}
	if len(lines) <= idx+2 || !strings.HasPrefix(lines[idx], "--- a/") || !strings.HasPrefix(lines[idx+2], "@@ ") {
		return nil, errPatch
	}
	name := strings.TrimPrefix(lines[idx], "--- a/")
	if !reviewable(name) || lines[idx+1] != "+++ b/"+name {
		return nil, errPatch
	}
	header := "diff --git a/" + name + " b/" + name
	if idx == 0 {
		text = header + "\n" + text
	} else if lines[0] != header {
		return nil, errPatch
	}
	files, extra, err := gitdiff.Parse(strings.NewReader(text))
	if err != nil || len(files) != 1 || strings.TrimSpace(extra) != "" {
		return nil, errPatch
	}
	f := files[0]
	if f.IsNew || f.IsDelete || f.IsCopy || f.IsRename || f.IsBinary || f.OldName != f.NewName || f.NewName != name || !reviewable(f.NewName) || len(f.TextFragments) == 0 || len(f.TextFragments) > 128 || f.OldMode != f.NewMode {
		return nil, errPatch
	}
	for _, block := range f.TextFragments {
		if block.OldPosition < 0 || block.OldPosition > 3501 || block.NewPosition < 0 || block.NewPosition > 3501 || block.OldLines < 0 || block.OldLines > 3500 || block.NewLines < 0 || block.NewLines > 3500 || block.Validate() != nil {
			return nil, errPatch
		}
	}
	return f, nil
}
func proposals(answer string) ([]Proposal, []string) {
	var meta []Proposal
	var bodies []string
	for _, match := range diffFence.FindAllStringSubmatch(answer, 16) {
		f, err := parsePatch(match[1])
		if err != nil {
			continue
		}
		meta = append(meta, Proposal{Path: f.NewName, Status: "pending"})
		bodies = append(bodies, match[1])
	}
	return meta, bodies
}

// Old replies can still be encoded by MyGo. Copy only the updated slice
// headers and proposals. All text and immutable step lists remain shared.
func (c *conversation) setProposalStatus(req PatchRequest, status string) {
	messages := slices.Clone(c.messages)
	m := &messages[req.Message]
	m.Proposals = slices.Clone(m.Proposals)
	m.Proposals[req.Proposal].Status = status
	c.messages = messages
}

func (h *Host) proposal(req PatchRequest) (Proposal, string, error) {
	if h.space.current == nil || req.Message < 0 || req.Message >= len(h.space.current.messages) || req.Proposal < 0 || !h.space.folder.valid() {
		return Proposal{}, "", errGone
	}
	msg := &h.space.current.messages[req.Message]
	if msg.Error != "" || req.Proposal >= len(msg.Proposals) {
		return Proposal{}, "", errPatch
	}
	p := msg.Proposals[req.Proposal]
	if p.Status != "pending" {
		return Proposal{}, "", errGone
	}
	_, bodies := proposals(msg.Answer)
	if req.Proposal >= len(bodies) {
		return Proposal{}, "", errPatch
	}
	text := req.Text
	if text == "" {
		text = bodies[req.Proposal]
	}
	return p, text, nil
}

func makePreview(folder identity, name, patch string) (Comparison, error) {
	f, err := parsePatch(patch)
	if err != nil || f.NewName != name {
		return Comparison{}, errPatch
	}
	parent, err := openParent(folder, name)
	if err != nil {
		return Comparison{}, err
	}
	defer parent.Close()
	before, _, err := readLocal(parent, name)
	if err != nil {
		return Comparison{}, err
	}
	var proposed bytes.Buffer
	if gitdiff.Apply(&proposed, bytes.NewReader(before), f) != nil || bytes.Equal(before, proposed.Bytes()) {
		return Comparison{}, errPatch
	}
	view, err := compare(name, before, proposed.Bytes())
	if err != nil {
		return Comparison{}, err
	}
	view.Stamp = fingerprint([]byte(folder.key() + "\x00" + name + "\x00" + string(before) + "\x00" + patch))
	view.Patch = patch
	return view, nil
}

func (h *Host) Preview(rev int, req PatchRequest) (Comparison, error) {
	if err := h.lockRevision(rev); err != nil {
		return Comparison{}, err
	}
	defer h.mu.Unlock()
	p, patch, err := h.proposal(req)
	if err != nil {
		return Comparison{}, err
	}
	return makePreview(h.space.folder, p.Path, patch)
}

func replaceReviewed(folder identity, view Comparison) error {
	parent, err := openParent(folder, view.Path)
	if err != nil {
		return err
	}
	defer parent.Close()
	before, info, err := readLocal(parent, view.Path)
	if err != nil || string(before) != view.Before {
		return errConflict
	}
	var key [12]byte
	if _, err := rand.Read(key[:]); err != nil {
		return errFile
	}
	temp := ".kipivo-review-" + hex.EncodeToString(key[:])
	out, err := parent.OpenFile(temp, os.O_EXCL|os.O_WRONLY|os.O_CREATE, 0600)
	if err != nil {
		return errFile
	}
	defer parent.Remove(temp)
	if _, err = out.WriteString(view.After); err == nil {
		err = out.Chmod(info.Mode().Perm())
	}
	if err == nil {
		err = out.Sync()
	}
	if closeErr := out.Close(); err != nil || closeErr != nil {
		return errFile
	}
	latest, last, err := readLocal(parent, view.Path)
	if err != nil || !folder.valid() || !os.SameFile(info, last) || !bytes.Equal(latest, before) {
		return errConflict
	}
	if parent.Rename(temp, filepath.Base(view.Path)) != nil {
		return errFile
	}
	return nil
}
func (h *Host) Decide(ctx context.Context, rev int, req PatchRequest) (State, error) {
	return h.change(rev, func() error {
		p, patch, err := h.proposal(req)
		if err != nil {
			return err
		}
		if req.Reject {
			h.space.current.setProposalStatus(req, "rejected")
			h.remember()
			return nil
		}
		view, err := makePreview(h.space.folder, p.Path, patch)
		if err != nil || req.Stamp == "" || req.Stamp != view.Stamp {
			return errConflict
		}
		if !h.dialogs.Confirm(ctx, "apply", req.Locale, filepath.Join(h.space.folder.path, p.Path), fmt.Sprintf("%d → %d bytes", len(view.Before), len(view.After))) {
			return nil
		}
		if ctx.Err() != nil || !h.space.folder.valid() {
			return errGone
		}
		if err := replaceReviewed(h.space.folder, view); err != nil {
			return err
		}
		h.space.current.setProposalStatus(req, "applied")
		h.remember()
		return nil
	})
}
