// Package ui builds Kipivo's native Go UI views (such as the system tray
// popover) using MyGo's pure-Go UI toolkit. It stays independent of the host
// runtime and WebView bindings; callers supply snapshots and action callbacks.
package ui

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"math"
	"runtime"
)

// TrayIcon returns a crisp 32x32 PNG of Kipivo's geometric K mark. On macOS it
// draws pure black on transparent so AppKit template tinting adapts to both
// light and dark menu bars.
func TrayIcon() []byte {
	const size = 32
	img := image.NewNRGBA(image.Rect(0, 0, size, size))
	ink := color.NRGBA{R: 28, G: 29, B: 28, A: 255}
	if runtime.GOOS == "darwin" {
		ink = color.NRGBA{R: 0, G: 0, B: 0, A: 255}
	}

	// Draw a balanced rounded square frame with a crisp geometric "K" inside.
	for y := range size {
		for x := range size {
			fx, fy := float64(x)+0.5, float64(y)+0.5
			if insideK(fx, fy) {
				img.SetNRGBA(x, y, ink)
			}
		}
	}

	var buf bytes.Buffer
	_ = png.Encode(&buf, img)
	return buf.Bytes()
}

func insideK(x, y float64) bool {
	if y < 5 || y > 27 {
		return false
	}
	// Left vertical stem.
	if x >= 7 && x <= 11.6 {
		return true
	}
	// Upper diagonal arm from (11.5, 16.5) to (23.5, 5.5).
	if distToSegment(x, y, 11.4, 16.4, 23.6, 6.2) <= 2.25 {
		return true
	}
	// Lower diagonal leg from (14.4, 14.8) to (24.0, 26.0).
	if distToSegment(x, y, 14.4, 14.8, 24.0, 25.8) <= 2.3 {
		return true
	}
	return false
}

func distToSegment(px, py, ax, ay, bx, by float64) float64 {
	dx, dy := bx-ax, by-ay
	lengthSq := dx*dx + dy*dy
	if lengthSq == 0 {
		return math.Hypot(px-ax, py-ay)
	}
	t := ((px-ax)*dx + (py-ay)*dy) / lengthSq
	if t < 0 {
		t = 0
	} else if t > 1 {
		t = 1
	}
	projX, projY := ax+t*dx, ay+t*dy
	return math.Hypot(px-projX, py-projY)
}
