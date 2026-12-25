package diff

import (
	"slices"
	"strconv"
	"strings"
)

// A lineEdit replaces old[oldStart:oldEnd] with new[newStart:newEnd].
type lineEdit struct{ oldStart, oldEnd, newStart, newEnd int }

func lineEdits(old, new []string) []lineEdit {
	start, left, right := changedSpan(old, new)
	if len(left) == 0 || len(right) == 0 || len(left) == 1 && len(right) == 1 {
		return []lineEdit{{start, start + len(left), start, start + len(right)}}
	}

	a, b := indexLines(left, right)
	matcher := lineMatcher{a, b, make([]uint64, len(b)+1)}
	if _, aligned := matcher.alignedMatches(); !aligned {
		return matcher.backtrack(start)
	}

	var edits []lineEdit
	for i := 0; i < len(a); {
		from := i
		for i < len(a) && a[i] != b[i] {
			i++
		}
		edits = append(edits, lineEdit{start + from, start + i, start + from, start + i})
		for i < len(a) && a[i] == b[i] {
			i++
		}
	}
	return edits
}

func (m lineMatcher) backtrack(start int) []lineEdit {
	// One bit per cell, bounded by the caller's preview limits.
	height := len(m.right)
	history := make([]uint64, (len(m.left)+63)/64*height)
	m.lcs(make([]uint64, height), history)

	var edits []lineEdit
	i, j := len(m.left), len(m.right)
	for i > 0 || j > 0 {
		endOld, endNew := i, j
		for i > 0 && j > 0 && m.left[i-1] != m.right[j-1] {
			// A zero bit means dropping the last old line keeps the
			// same LCS length. Otherwise drop the last new line.
			col := i - 1
			if history[col/64*height+j-1]&(1<<(col%64)) == 0 {
				i--
			} else {
				j--
			}
		}
		if i == 0 || j == 0 {
			i, j = 0, 0
		}
		edits = append(edits, lineEdit{start + i, start + endOld, start + j, start + endNew})
		for i > 0 && j > 0 && m.left[i-1] == m.right[j-1] {
			i--
			j--
		}
	}
	slices.Reverse(edits)
	return edits
}

func diffLines(text string) []string {
	lines := strings.SplitAfter(text, "\n")
	if lines[len(lines)-1] == "" {
		return lines[:len(lines)-1]
	}
	lines[len(lines)-1] += "\n\\ No newline at end of file\n"
	return lines
}

// Unified ranges are one-based. Empty ranges name the preceding line,
// and single-line ranges omit the count.
func writeRange(out *strings.Builder, start, end int) {
	n := end - start
	if n != 0 {
		start++
	}
	var buf [32]byte
	text := strconv.AppendInt(buf[:0], int64(start), 10)
	if n != 1 {
		text = strconv.AppendInt(append(text, ','), int64(n), 10)
	}
	out.Write(text)
}

// Unified generates a unified diff between before and after for name.
func Unified(name, before, after string) string {
	if before == after {
		return ""
	}
	old, new := diffLines(before), diffLines(after)
	edits := lineEdits(old, new)
	var out strings.Builder
	out.WriteString("--- a/" + name + "\n+++ b/" + name + "\n")
	write := func(prefix byte, lines []string) {
		for _, line := range lines {
			out.WriteByte(prefix)
			out.WriteString(line)
		}
	}

	const contextLines = 3
	for len(edits) > 0 {
		// Adjacent edits share a hunk when their context overlaps or touches.
		n := 1
		for n < len(edits) && edits[n].oldStart-edits[n-1].oldEnd <= 2*contextLines {
			n++
		}
		first, last := edits[0], edits[n-1]
		leading := min(contextLines, first.oldStart)
		trailing := min(contextLines, len(old)-last.oldEnd)
		start, end := first.oldStart-leading, last.oldEnd+trailing
		out.WriteString("@@ -")
		writeRange(&out, start, end)
		out.WriteString(" +")
		writeRange(&out, first.newStart-leading, last.newEnd+trailing)
		out.WriteString(" @@\n")
		for _, edit := range edits[:n] {
			write(' ', old[start:edit.oldStart])
			write('-', old[edit.oldStart:edit.oldEnd])
			write('+', new[edit.newStart:edit.newEnd])
			start = edit.oldEnd
		}
		write(' ', old[start:end])
		edits = edits[n:]
	}
	return out.String()
}
