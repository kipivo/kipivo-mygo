package host

import (
	"bytes"
	"fmt"
	"slices"
	"testing"
)

func BenchmarkCompare(b *testing.B) {
	for _, name := range []string{"single", "spread", "repeated", "mixed"} {
		b.Run(name, func(b *testing.B) {
			var before, after bytes.Buffer
			for i := range 3000 {
				line := fmt.Sprintf("const line%04d = value%04d + %d;\n", i, i, i%100)
				if name == "repeated" {
					line = fmt.Sprintf("  row(%d);\n", i%9)
				}
				before.WriteString(line)
				switch name {
				case "single":
					if i == 1500 {
						line = "const changed = 1;\n"
					}
				case "spread", "repeated":
					if i%10 == 5 {
						line = fmt.Sprintf("const line%04d = changed(%d);\n", i, i)
					}
				case "mixed":
					if i%40 == 17 {
						continue
					}
					if i%50 == 27 {
						fmt.Fprintf(&after, "new line %d\n", i)
					}
				}
				after.WriteString(line)
			}
			b.ReportAllocs()
			for b.Loop() {
				view, err := compare("sample.ts", before.Bytes(), after.Bytes())
				if err != nil || view.Diff == "" {
					b.Fatal("expected a preview", err)
				}
			}
		})
	}
}

func BenchmarkGoCount(b *testing.B) {
	left := make([]uint32, 1200)
	for i := range left {
		left[i] = uint32(i + 1)
	}
	single := slices.Clone(left)
	single[600] = 1201
	spread := slices.Clone(left)
	for i := 15; i < len(spread); i += 30 {
		spread[i] += 1200
	}
	shifted := append(slices.Clone(left[1:]), left[0])
	for _, tc := range []struct {
		name  string
		right []uint32
		want  int
	}{{"single", single, 1}, {"spread", spread, 40}, {"shifted", shifted, 1}} {
		b.Run(tc.name, func(b *testing.B) {
			b.ReportAllocs()
			for b.Loop() {
				if added, removed := goCount(left, tc.right); added != tc.want || removed != tc.want {
					b.Fatal("wrong counts")
				}
			}
		})
	}
}
