package host

import (
	"bytes"
	"fmt"
	"math/rand/v2"
	"strings"
	"testing"

	"github.com/bluekeyes/go-gitdiff/gitdiff"
)

func TestChangeCounts(t *testing.T) {
	count := counter(goCount)
	for _, tc := range []struct {
		name           string
		left, right    []uint32
		added, removed int
	}{
		{"empty", []uint32{}, []uint32{}, 0, 0},
		{"insert", []uint32{1, 2}, []uint32{1, 2, 2, 2}, 2, 0},
		{"delete", []uint32{1, 2, 1, 2}, []uint32{1, 2}, 0, 2},
		{"move", []uint32{1, 2, 3, 4}, []uint32{2, 3, 4, 1}, 1, 1},
		{"repeated", []uint32{1, 2, 1, 2, 1}, []uint32{1, 1, 2, 1, 1}, 1, 1},
		{"sparse IDs", []uint32{0, ^uint32(0), 1}, []uint32{1, 0, ^uint32(0), 2}, 2, 1},
		{"limit", make([]uint32, 1200), []uint32{}, 0, 1200},
	} {
		added, removed, ok := count.changes(tc.left, tc.right)
		if !ok || added != tc.added || removed != tc.removed {
			t.Errorf("%s: got +%d -%d (counted %t)", tc.name, added, removed, ok)
		}
	}
	// Limits apply to the full inputs, even when the middle would be empty.
	valid := make([]uint32, 1200)
	for _, invalid := range [][]uint32{nil, make([]uint32, 1201)} {
		if _, _, ok := count.changes(invalid, valid); ok {
			t.Error("counted missing or oversized inputs")
		}
		if _, _, ok := count.changes(valid, invalid); ok {
			t.Error("counted missing or oversized inputs")
		}
	}
}

func TestUnifiedPreview(t *testing.T) {
	const header = "--- a/data.txt\n+++ b/data.txt\n"
	const missing = "\\ No newline at end of file\n"
	for _, tc := range []struct{ name, before, after, want string }{
		{"unchanged", "same", "same", ""},
		{"new file", "", "new\n", header + "@@ -0,0 +1 @@\n+new\n"},
		{"deleted file", "old\n", "", header + "@@ -1 +0,0 @@\n-old\n"},
		{"no final LF", "one\n", "one", header + "@@ -1 +1 @@\n-one\n+one\n" + missing},
		{"CRLF", "旧\r\nlast", "新\r\nlast", header + "@@ -1,2 +1,2 @@\n-旧\r\n+新\r\n last\n" + missing},
		{"touching context", "x\n1\n2\n3\n4\n5\n6\ny\n", "a\n1\n2\n3\n4\n5\n6\nb\n",
			header + "@@ -1,8 +1,8 @@\n-x\n+a\n 1\n 2\n 3\n 4\n 5\n 6\n-y\n+b\n"},
		{"shifted hunks", "1\n2\n3\n4\n5\n6\n7\n8\n", "a\n1\n2\n3\n4\n5\n6\n7\nb\n",
			header + "@@ -1,3 +1,4 @@\n+a\n 1\n 2\n 3\n@@ -5,4 +6,4 @@\n 5\n 6\n 7\n-8\n+b\n"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			view, err := compare("data.txt", []byte(tc.before), []byte(tc.after))
			if err != nil || view.Before != tc.before || view.After != tc.after || view.Diff != tc.want {
				t.Fatalf("unexpected preview %q, error %v", view.Diff, err)
			}
		})
	}
}

func TestPreviewAtLineLimit(t *testing.T) {
	// The repeated middle has no unique anchor. It should still be context,
	// not thousands of apparent replacements.
	middle := strings.Repeat("same\n", 3498)
	before := []byte("first\n" + middle + "last\n")
	after := []byte("one\ntwo\n" + middle)
	view, err := compare("data.txt", before, after)
	want := "--- a/data.txt\n+++ b/data.txt\n" +
		"@@ -1,4 +1,5 @@\n-first\n+one\n+two\n same\n same\n same\n" +
		"@@ -3497,4 +3498,3 @@\n same\n same\n same\n-last\n"
	if err != nil || view.Diff != want {
		t.Fatalf("expected two focused hunks at the preview limit, got %d bytes, error %v", len(view.Diff), err)
	}
	if _, err := compare("data.txt", before, append(after, '\n')); err != errFile {
		t.Fatal("accepted a preview over the line limit")
	}
}

// Use scalar dynamic programming as an independent oracle for both the
// integer counts and the text preview, including cross-word matches.
func referenceLCS(left, right []uint32) int {
	prev, next := make([]int, len(right)+1), make([]int, len(right)+1)
	for _, a := range left {
		for j, b := range right {
			if a == b {
				next[j+1] = prev[j] + 1
			} else {
				next[j+1] = max(next[j], prev[j+1])
			}
		}
		prev, next = next, prev
	}
	return prev[len(right)]
}

func TestDiffRoundTrip(t *testing.T) {
	random := rand.New(rand.NewPCG(31, 29))
	fixture := func(n int) ([]uint32, string) {
		ids := make([]uint32, n)
		var text strings.Builder
		for i := range ids {
			ids[i] = random.Uint32N(11)
			fmt.Fprintf(&text, "row %d\n", ids[i])
		}
		return ids, text.String()
	}
	for _, n := range []int{1, 63, 64, 65, 127, 128, 129, 1200} {
		for _, m := range []int{n - 1, n, min(n+1, 1200)} {
			left, before := fixture(n)
			right, after := fixture(m)
			common := referenceLCS(left, right)
			added, removed := goCount(left, right)
			if added != m-common || removed != n-common {
				t.Fatalf("%d to %d lines: got +%d -%d, want +%d -%d", n, m, added, removed, m-common, n-common)
			}
			view, err := compare("data.txt", []byte(before), []byte(after))
			if err != nil {
				t.Fatal(err)
			}
			if before == after {
				if view.Diff != "" {
					t.Fatal("identical inputs produced a patch")
				}
				continue
			}
			files, extra, err := gitdiff.Parse(strings.NewReader(view.Diff))
			if err != nil || extra != "" || len(files) != 1 {
				t.Fatalf("%d to %d lines: invalid preview: %v", n, m, err)
			}
			var applied bytes.Buffer
			if err := gitdiff.Apply(&applied, strings.NewReader(before), files[0]); err != nil || applied.String() != after {
				t.Fatalf("%d to %d lines: preview did not reproduce the new file: %v", n, m, err)
			}
			for _, hunk := range files[0].TextFragments {
				added -= int(hunk.LinesAdded)
				removed -= int(hunk.LinesDeleted)
			}
			if added != 0 || removed != 0 {
				t.Fatalf("%d to %d lines: preview and counter disagree", n, m)
			}
		}
	}
}
