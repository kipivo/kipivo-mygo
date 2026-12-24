package host

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

const sampleDiff = "--- a/data.txt\n+++ b/data.txt\n@@ -1 +1 @@\n-before\n+approved\n"

func reviewHost(t *testing.T) *Host {
	t.Helper()
	temp := t.TempDir()
	r := Runtime{Profile: filepath.Join(temp, ".kipivo-mygo", "test")}
	dir := filepath.Join(temp, "sample")
	if ensureProfile(r.Profile) != nil || os.Mkdir(dir, 0700) != nil {
		t.Fatal("fixture setup")
	}
	h := New(r, Dialogs{Confirm: func(context.Context, string, string, string, string) bool { return true }})
	var err error
	h.space.folder, err = project(dir, r.Profile)
	if err != nil {
		t.Fatal(err)
	}
	h.space.startChat("")
	t.Cleanup(h.Close)
	return h
}

func TestProjectReadDiscardsStaleResults(t *testing.T) {
	for _, change := range []string{"switch", "replace"} {
		t.Run(change, func(t *testing.T) {
			h := reviewHost(t)
			rev := h.space.version
			want := errGone
			result, err := readProject(h, rev, func(folder identity) (Comparison, error) {
				if change == "switch" {
					next := t.TempDir()
					h.dialogs.Pick = func(context.Context, bool, string) (string, error) { return next, nil }
					if _, err := h.Choose(t.Context(), rev, "en"); err != nil {
						t.Fatalf("read locked the workspace: %v", err)
					}
				} else {
					want = errProject
					if err := os.Rename(folder.path, folder.path+"-moved"); err != nil {
						t.Fatal(err)
					}
					if err := os.Mkdir(folder.path, 0700); err != nil {
						t.Fatal(err)
					}
				}
				return Comparison{After: "stale"}, nil
			})
			if err != want || result != (Comparison{}) {
				t.Fatalf("stale project result was not discarded: %v", err)
			}
		})
	}
}

func TestInspectChanges(t *testing.T) {
	h := reviewHost(t)
	write := func(name, text string) {
		if os.WriteFile(filepath.Join(h.space.folder.path, name), []byte(text), 0600) != nil {
			t.Fatal("fixture write")
		}
	}
	git := func(args ...string) {
		c := exec.Command("/usr/bin/git", args...)
		c.Env = []string{"HOME=" + t.TempDir(), "GIT_CONFIG_NOSYSTEM=1", "PATH=/usr/bin:/bin"}
		c.Dir = h.space.folder.path
		if c.Run() != nil {
			t.Fatal("fixture git " + args[0])
		}
	}
	git("init", "-q")
	write("data.txt", "one\n")
	write("deleted", "gone\n")
	git("add", "--all")
	git("-c", "user.name=Example", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", "fixture")
	write("data.txt", "staged\n")
	git("add", "data.txt")
	write("data.txt", "after\n")
	write("new file", "new\n")
	write(".env", "skip\n")
	write("file.key", "skip\n")
	if os.Remove(filepath.Join(h.space.folder.path, "deleted")) != nil {
		t.Fatal("fixture remove")
	}
	list, err := h.Changes(t.Context(), h.space.version)
	if err != nil || len(list.Files) != 3 {
		t.Fatalf("changes count %d, %v", len(list.Files), err)
	}
	for _, c := range list.Files {
		d, err := h.Inspect(t.Context(), h.space.version, c.Path)
		if err != nil || d.Diff == "" {
			t.Fatal("missing comparison", err)
		}
		switch c.Path {
		case "data.txt":
			if c.Index != "M" || c.Work != "M" || d.Before != "one\n" || d.After != "after\n" {
				t.Fatal("HEAD comparison failed")
			}
		case "deleted":
			if d.After != "" || d.Before != "gone\n" {
				t.Fatal("deleted file missing")
			}
		case "new file":
			if d.Before != "" || d.After != "new\n" {
				t.Fatal("untracked file missing")
			}
		default:
			t.Fatal("private path included")
		}
	}
	if _, err := h.Inspect(t.Context(), h.space.version, ".env"); err == nil {
		t.Fatal("private file exposed")
	}
}
func TestReviewOnce(t *testing.T) {
	for _, kind := range []string{"apply", "changed", "race", "reject", "deny", "linked"} {
		t.Run(kind, func(t *testing.T) {
			h := reviewHost(t)
			path := filepath.Join(h.space.folder.path, "data.txt")
			write := func(text string) {
				if os.WriteFile(path, []byte(text), 0640) != nil {
					t.Fatal("fixture write")
				}
			}
			write("before\n")
			answer := "Here is the patch.\n```diff\n" + sampleDiff + "```\n"
			props, _ := proposals(answer)
			if len(props) != 1 {
				t.Fatal("invalid proposal count")
			}
			h.space.current.messages = []Exchange{{Answer: answer, Proposals: props}}
			req := PatchRequest{}
			v, err := h.Preview(h.space.version, req)
			if err != nil || v.After != "approved\n" || v.Diff != sampleDiff || v.Patch != sampleDiff {
				t.Fatal("preview failed", err)
			}
			req.Text = strings.Replace(v.Patch, "approved", "edited", 1)
			v, err = h.Preview(h.space.version, req)
			if err != nil || v.After != "edited\n" {
				t.Fatal("edited preview failed")
			}
			req.Stamp = v.Stamp
			if kind == "changed" {
				write("new\n")
			}
			if kind == "linked" {
				if os.Link(path, path+"2") != nil {
					t.Fatal("fixture link")
				}
			}
			if kind == "reject" {
				req.Reject = true
			}
			h.dialogs.Confirm = func(_ context.Context, action, locale, p, extra string) bool {
				if action != "apply" || p != path || kind == "reject" {
					t.Error("wrong confirmation")
				}
				if kind == "race" {
					write("new\n")
				}
				return kind != "deny"
			}
			next, err := h.Decide(t.Context(), h.space.version, req)
			expected := "before\n"
			switch kind {
			case "apply":
				expected = "edited\n"
				if err != nil || next.Messages[0].Proposals[0].Status != "applied" {
					t.Fatal("apply failed", err)
				}
			case "changed", "race":
				expected = "new\n"
				if err != errConflict {
					t.Error("accepted stale file")
				}
			case "linked":
				if err == nil {
					t.Error("accepted link")
				}
			case "reject":
				if err != nil || next.Messages[0].Proposals[0].Status != "rejected" {
					t.Error("no rejection")
				}
			}
			data, _ := os.ReadFile(path)
			if string(data) != expected || h.space.permissions.write {
				t.Fatal("unexpected file or access")
			}
			if kind == "apply" {
				if _, err := h.Decide(t.Context(), h.space.version, req); err == nil {
					t.Error("decision replayed")
				}
			}
		})
	}
}
func TestRefuseInvalidProposals(t *testing.T) {
	for _, name := range []string{"../data.txt", ".git/config", "src/.env", "/absolute", "x.pem", "secrets/id_ed25519", "folder/../path"} {
		if _, err := parsePatch(strings.ReplaceAll(sampleDiff, "data.txt", name)); err == nil {
			t.Error("invalid path accepted")
		}
	}
	if _, err := parsePatch(sampleDiff + sampleDiff); err == nil {
		t.Fatal("multi-file patch accepted")
	}
}
