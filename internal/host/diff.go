package host

type counter func([]uint32, []uint32) (int, int)

func (fn counter) changes(left, right []uint32) (int, int, bool) {
	if fn == nil || left == nil || right == nil || len(left) > 1200 || len(right) > 1200 {
		return 0, 0, false
	}
	plus, minus := fn(left, right)
	if plus < 0 || minus < 0 || plus > len(right) || minus > len(left) {
		return 0, 0, false
	}
	return plus, minus, true
}

// Count inserted and deleted lines by finding a longest common subsequence.
// The worker assigns equal lines the same ID on both sides of an edit.
func goCount(left, right []uint32) (int, int) {
	var row [1201]int
	for _, a := range left {
		corner := 0
		for j, b := range right {
			above := row[j+1]
			if a == b {
				row[j+1] = corner + 1
			} else {
				row[j+1] = max(above, row[j])
			}
			corner = above
		}
	}
	common := row[len(right)]
	return len(right) - common, len(left) - common
}
