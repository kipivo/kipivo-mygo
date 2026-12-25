package ui

import (
	"bytes"
	"image/png"
	"testing"

	mgui "github.com/egoist/mygo/ui"
)

func TestTrayIconIsValid32x32PNG(t *testing.T) {
	raw := TrayIcon()
	img, err := png.Decode(bytes.NewReader(raw))
	if err != nil {
		t.Fatalf("failed to decode tray icon PNG: %v", err)
	}
	if b := img.Bounds(); b.Dx() != 32 || b.Dy() != 32 {
		t.Fatalf("expected 32x32 tray icon, got %dx%d", b.Dx(), b.Dy())
	}
	opaque := 0
	for y := range 32 {
		for x := range 32 {
			_, _, _, a := img.At(x, y).RGBA()
			if a > 0 {
				opaque++
			}
		}
	}
	if opaque < 40 {
		t.Fatalf("expected visible K mark pixels, got only %d", opaque)
	}
}

func TestTrayViewRendersStatusAndHandlesActions(t *testing.T) {
	shown := 0
	hidden := 0
	synced := 0
	quit := 0

	model := NewTrayModel(TraySnapshot{
		Locale:        "en",
		Project:       "kipivo-mygo",
		Model:         "GPT-5",
		AccountName:   "Ada",
		AccountStatus: "signedIn",
		AllowWrite:    false,
		TasksRunning:  true,
		TasksQueued:   1,
		TasksTotal:    3,
		SyncStatus:    "synced",
		WindowVisible: true,
	}, TrayActions{
		ShowWindow:   func() { shown++ },
		HideWindow:   func() { hidden++ },
		SyncSettings: func() { synced++ },
		Refresh: func() TraySnapshot {
			return TraySnapshot{
				Locale:        "zh-CN",
				Project:       "kipivo-mygo",
				Model:         "GPT-5",
				AccountName:   "Ada",
				AccountStatus: "signedIn",
				AllowWrite:    true,
				TasksRunning:  false,
				TasksPaused:   true,
				TasksQueued:   0,
				TasksTotal:    3,
				SyncStatus:    "synced",
				WindowVisible: false,
			}
		},
		Quit: func() { quit++ },
	})

	tester := mgui.NewTester(model.View, 300, 290)
	defer tester.Close()

	if !tester.HasText("Kipivo MyGo") || !tester.HasText("kipivo-mygo") || !tester.HasText("GPT-5") || !tester.HasText("Read-only") || !tester.HasText("Running (1/3)") || !tester.HasText("Preferences synced") {
		t.Fatalf("missing expected English tray status texts: %v", tester.Texts())
	}

	if err := tester.Click("Hide window"); err != nil {
		t.Fatalf("Click Hide window failed: %v", err)
	}
	if hidden != 1 || !tester.HasText("Show window") {
		t.Fatalf("expected window hidden and button toggled, hidden=%d texts=%v", hidden, tester.Texts())
	}

	if err := tester.Click("Show window"); err != nil {
		t.Fatalf("Click Show window failed: %v", err)
	}
	if shown != 1 {
		t.Fatalf("expected shown=1, got %d", shown)
	}

	if err := tester.Click("Sync"); err != nil {
		t.Fatalf("Click Sync failed: %v", err)
	}
	if synced != 1 || !tester.HasText("Preference sync requested.") {
		t.Fatalf("expected sync callback invoked, synced=%d texts=%v", synced, tester.Texts())
	}

	if err := tester.Click("Refresh"); err != nil {
		t.Fatalf("Click Refresh failed: %v", err)
	}
	if !tester.HasText("显示主窗口") || !tester.HasText("允许写入") || !tester.HasText("已暂停 (0/3)") {
		t.Fatalf("expected refreshed Chinese status texts, got %v", tester.Texts())
	}

	if err := tester.Click("退出"); err != nil {
		t.Fatalf("Click Quit failed: %v", err)
	}
	if quit != 1 {
		t.Fatalf("expected quit=1, got %d", quit)
	}

	if untracked := tester.Untracked(); len(untracked) > 0 {
		t.Fatalf("unexpected untracked signal reads in tray view: %v", untracked)
	}
}
