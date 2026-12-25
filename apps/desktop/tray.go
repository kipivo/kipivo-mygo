package main

import (
	"context"
	"sync"

	"kipivo-mygo/internal/host"
	"kipivo-mygo/internal/ui"
	"kipivo-mygo/internal/window"
)

type trayController struct {
	app    window.App
	win    window.Window
	agent  *host.Host
	model  *ui.TrayModel
	tray   window.Tray
	mu     sync.Mutex
	flyout window.Flyout
}

func (c *trayController) snapshot() ui.TraySnapshot {
	st := c.agent.TrayStatus()
	return ui.TraySnapshot{
		Locale:        st.Locale,
		Project:       st.Project,
		Model:         st.Model,
		AccountName:   st.AccountName,
		AccountStatus: st.AccountStatus,
		AllowWrite:    st.AllowWrite,
		BrowserHost:   st.BrowserHost,
		TasksRunning:  st.TasksRunning,
		TasksPaused:   st.TasksPaused,
		TasksQueued:   st.TasksQueued,
		TasksTotal:    st.TasksTotal,
		SyncStatus:    st.SyncStatus,
		WindowVisible: c.win.IsVisible(),
	}
}

func (c *trayController) closeFlyout() {
	c.mu.Lock()
	current := c.flyout
	c.flyout = nil
	c.mu.Unlock()
	if current != nil {
		current.Close()
	}
}

func (c *trayController) clearFlyout(target window.Flyout) {
	c.mu.Lock()
	if c.flyout == target {
		c.flyout = nil
	}
	c.mu.Unlock()
}

func (c *trayController) showWindow() {
	c.closeFlyout()
	c.win.Show()
}

func (c *trayController) toggleFlyout() {
	c.mu.Lock()
	open := c.flyout != nil
	c.mu.Unlock()
	if open {
		c.closeFlyout()
		return
	}
	c.model.Update(c.snapshot())
	c.model.SetNotice("")
	opened, err := c.tray.OpenFlyout(window.FlyoutOptions{
		Width:     300,
		Height:    290,
		Gap:       4,
		Focusable: true,
		Shadow:    true,
		Popover:   true,
		Content:   c.model.View,
	})
	if err != nil {
		return
	}
	c.mu.Lock()
	c.flyout = opened
	c.mu.Unlock()
	opened.OnClosed(func() { c.clearFlyout(opened) })
}

func attachTray(app window.App, w window.Window, agent *host.Host) {
	ctrl := &trayController{app: app, win: w, agent: agent}
	ctrl.model = ui.NewTrayModel(ctrl.snapshot(), ui.TrayActions{
		ShowWindow: ctrl.showWindow,
		HideWindow: w.Hide,
		SyncSettings: func() {
			go agent.SyncSettingsFromTray(context.Background())
		},
		Refresh: ctrl.snapshot,
		Quit: func() {
			ctrl.closeFlyout()
			app.Quit()
		},
	})

	tray, err := app.NewTray(window.TrayOptions{
		ID:             "kipivo-mygo",
		Icon:           ui.TrayIcon(),
		IconIsTemplate: true,
		ToolTip:        appName,
		Menu: []window.MenuItem{
			{Label: "Show " + appName, OnClick: ctrl.showWindow},
			{Separator: true},
			{Label: "Quit " + appName, Quit: true},
		},
	})
	if err != nil {
		return
	}
	ctrl.tray = tray

	tray.OnClick(ctrl.toggleFlyout)
	tray.OnRightClick(func() {
		ctrl.closeFlyout()
		tray.PopUpMenu()
	})
	app.OnWillQuit(func() {
		ctrl.closeFlyout()
		tray.Destroy()
	})
}
