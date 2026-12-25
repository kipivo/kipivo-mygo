package diff

import (
	"math/bits"
	"slices"
)

const MaxCountLines = 1200

type Counter func([]uint32, []uint32) (int, int)

func (fn Counter) Changes(left, right []uint32) (int, int, bool) {
	if fn == nil || left == nil || right == nil || len(left) > MaxCountLines || len(right) > MaxCountLines {
		return 0, 0, false
	}
	plus, minus := fn(left, right)
	if plus < 0 || minus < 0 || plus > len(right) || minus > len(left) {
		return 0, 0, false
	}
	return plus, minus, true
}

// Count computes added and removed line counts from worker-assigned line IDs.
// The worker assigns equal lines the same ID on both sides of an edit.
func Count(left, right []uint32) (int, int) {
	_, left, right = changedSpan(left, right)
	if len(left) == 0 || len(right) == 0 || len(left) == 1 && len(right) == 1 {
		return len(right), len(left)
	}

	// The worker numbers distinct lines consecutively across both inputs.
	// Remap sparse IDs before using them as indexes, even for unexpected frames.
	if max(slices.Max(left), slices.Max(right)) > 2*MaxCountLines {
		left, right = indexLines(left, right)
	}
	var masks [2*MaxCountLines + 1]uint64
	matcher := lineMatcher{left, right, masks[:]}
	common, aligned := matcher.alignedMatches()
	if !aligned {
		var borrow [MaxCountLines]uint64
		common = matcher.lcs(borrow[:len(right)], nil)
	}
	return len(right) - common, len(left) - common
}

// Equal prefixes and suffixes can always be part of a longest common
// subsequence. Keep the starting offset for the preview's line numbers.
func changedSpan[T comparable](left, right []T) (int, []T, []T) {
	start := 0
	for start < len(left) && start < len(right) && left[start] == right[start] {
		start++
	}
	i, j := len(left), len(right)
	for i > start && j > start && left[i-1] == right[j-1] {
		i--
		j--
	}
	return start, left[start:i], right[start:j]
}

// Number the right side from one. Lines missing from it can all share zero.
func indexLines[T comparable](left, right []T) ([]uint32, []uint32) {
	ids := make(map[T]uint32, len(right))
	a, b := make([]uint32, len(left)), make([]uint32, len(right))
	for i, line := range right {
		id := ids[line]
		if id == 0 {
			id = uint32(len(ids) + 1)
			ids[line] = id
		}
		b[i] = id
	}
	for i, line := range left {
		a[i] = ids[line]
	}
	return a, b
}

// masks has one slot per possible ID. The alignment check uses it as a
// set, then lcs clears and reuses it for each block of 64 columns.
type lineMatcher struct {
	left, right []uint32
	masks       []uint64
}

// If the remaining lines after matching equal positions are disjoint,
// those matches exhaust the multiset intersection. No shift can do better.
func (m lineMatcher) alignedMatches() (int, bool) {
	if len(m.left) != len(m.right) {
		return 0, false
	}

	common := 0
	for i, line := range m.left {
		if line == m.right[i] {
			common++
		} else {
			m.masks[line] = 1
		}
	}
	for i, line := range m.right {
		if line != m.left[i] && m.masks[line] != 0 {
			return 0, false
		}
	}
	return common, true
}

// lcs computes the longest common subsequence 64 columns at a time.
// A set bit marks a column where the LCS length increases for this row.
// Each row carries its borrow into the next block. Only previews store
// the history, in block order, to recover the edits afterwards.
func (m lineMatcher) lcs(borrow, history []uint64) int {
	common := 0
	for start := 0; start < len(m.left); start += 64 {
		block := m.left[start:min(start+64, len(m.left))]
		clear(m.masks)
		for j, line := range block {
			m.masks[line] |= 1 << j
		}
		var ends uint64
		for i, id := range m.right {
			// Subtraction moves each subsequence end to the earliest
			// available match in its gap. A borrow can span blocks.
			matches := m.masks[id]
			diff, next := bits.Sub64(ends, matches&^ends, borrow[i])
			ends = diff & (ends | matches)
			borrow[i] = next
			if history != nil {
				history[i] = ends
			}
		}
		common += bits.OnesCount64(ends)
		if history != nil {
			history = history[len(m.right):]
		}
	}
	return common
}
