package ui

import (
	"fmt"
	"runtime"

	s "github.com/egoist/mygo/style"
	mgui "github.com/egoist/mygo/ui"
)

// TraySnapshot is the read-only workspace state rendered inside the system tray
// popover. All fields are plain display values without secrets or raw paths.
type TraySnapshot struct {
	Locale        string
	Project       string
	Model         string
	AccountName   string
	AccountStatus string // "guest", "signedIn", "offline"
	AllowWrite    bool
	BrowserHost   string
	TasksRunning  bool
	TasksPaused   bool
	TasksQueued   int
	TasksTotal    int
	SyncStatus    string // "local", "synced", "offline", "error"
	WindowVisible bool
}

// TrayActions are host callbacks triggered by buttons in the tray popover.
type TrayActions struct {
	ShowWindow   func()
	HideWindow   func()
	SyncSettings func()
	Refresh      func() TraySnapshot
	Quit         func()
}

// TrayModel holds reactive state for the native system tray popover view.
type TrayModel struct {
	snapshot *mgui.Signal[TraySnapshot]
	notice   *mgui.Signal[string]
	actions  TrayActions
}

func NewTrayModel(initial TraySnapshot, actions TrayActions) *TrayModel {
	return &TrayModel{
		snapshot: mgui.NewSignal(initial),
		notice:   mgui.NewSignal(""),
		actions:  actions,
	}
}

func (m *TrayModel) Update(next TraySnapshot) { m.snapshot.Set(next) }
func (m *TrayModel) SetNotice(text string)    { m.notice.Set(text) }

type trayLabels struct {
	title         string
	refresh       string
	project       string
	noProject     string
	model         string
	noModel       string
	permissions   string
	readOnly      string
	workspaceEdit string
	tasks         string
	tasksRunning  string
	tasksPaused   string
	tasksIdle     string
	guest         string
	offline       string
	signedIn      string
	syncSynced    string
	syncLocal     string
	syncOffline   string
	syncError     string
	showWindow    string
	hideWindow    string
	syncNow       string
	syncedNotice  string
	refreshed     string
	quit          string
}

func labelsFor(locale string) trayLabels {
	if locale == "zh-CN" {
		return trayLabels{
			title:         "Kipivo MyGo",
			refresh:       "刷新",
			project:       "项目",
			noProject:     "未打开项目",
			model:         "模型",
			noModel:       "未选择模型",
			permissions:   "权限",
			readOnly:      "只读",
			workspaceEdit: "允许写入",
			tasks:         "后台任务",
			tasksRunning:  "运行中",
			tasksPaused:   "已暂停",
			tasksIdle:     "待机",
			guest:         "访客",
			offline:       "离线",
			signedIn:      "已登录",
			syncSynced:    "偏好已同步",
			syncLocal:     "仅本地保存",
			syncOffline:   "离线状态",
			syncError:     "同步待重试",
			showWindow:    "显示主窗口",
			hideWindow:    "隐藏主窗口",
			syncNow:       "同步偏好",
			syncedNotice:  "已触发偏好同步。",
			refreshed:     "状态已更新。",
			quit:          "退出",
		}
	}
	return trayLabels{
		title:         "Kipivo MyGo",
		refresh:       "Refresh",
		project:       "Project",
		noProject:     "No project open",
		model:         "Model",
		noModel:       "No model selected",
		permissions:   "Access",
		readOnly:      "Read-only",
		workspaceEdit: "Workspace write",
		tasks:         "Tasks",
		tasksRunning:  "Running",
		tasksPaused:   "Paused",
		tasksIdle:     "Idle",
		guest:         "Guest",
		offline:       "Offline",
		signedIn:      "Signed in",
		syncSynced:    "Preferences synced",
		syncLocal:     "Saved locally",
		syncOffline:   "Offline",
		syncError:     "Sync pending",
		showWindow:    "Show window",
		hideWindow:    "Hide window",
		syncNow:       "Sync",
		syncedNotice:  "Preference sync requested.",
		refreshed:     "Status updated.",
		quit:          "Quit",
	}
}

func (snap TraySnapshot) accountSummary() string {
	l := labelsFor(snap.Locale)
	switch snap.AccountStatus {
	case "signedIn":
		if snap.AccountName != "" {
			return l.signedIn + " · " + snap.AccountName
		}
		return l.signedIn
	case "offline":
		return l.offline
	default:
		return l.guest
	}
}

func (snap TraySnapshot) projectSummary() string {
	if snap.Project != "" {
		return snap.Project
	}
	return labelsFor(snap.Locale).noProject
}

func (snap TraySnapshot) modelSummary() string {
	if snap.Model != "" {
		return snap.Model
	}
	return labelsFor(snap.Locale).noModel
}

func (snap TraySnapshot) accessSummary() string {
	l := labelsFor(snap.Locale)
	mode := l.readOnly
	if snap.AllowWrite {
		mode = l.workspaceEdit
	}
	if snap.BrowserHost != "" {
		return mode + " · " + snap.BrowserHost
	}
	return mode
}

func (snap TraySnapshot) tasksSummary() string {
	l := labelsFor(snap.Locale)
	status := l.tasksIdle
	if snap.TasksRunning {
		status = l.tasksRunning
	} else if snap.TasksPaused {
		status = l.tasksPaused
	}
	if snap.TasksTotal > 0 {
		return fmt.Sprintf("%s (%d/%d)", status, snap.TasksQueued, snap.TasksTotal)
	}
	return status
}

func (snap TraySnapshot) syncSummary() string {
	l := labelsFor(snap.Locale)
	switch snap.SyncStatus {
	case "synced":
		return l.syncSynced
	case "offline":
		return l.syncOffline
	case "error":
		return l.syncError
	default:
		return l.syncLocal
	}
}

func (snap TraySnapshot) windowActionLabel() string {
	l := labelsFor(snap.Locale)
	if snap.WindowVisible {
		return l.hideWindow
	}
	return l.showWindow
}

var (
	trayBox      = s.Of(s.Width(s.Fill), s.Height(s.Fill), s.Padding(14), s.Gap(10))
	trayHeader   = s.Of(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(8))
	trayTitle    = s.Of(s.FontSize(15), s.FontWeight(s.Bold))
	traySubtitle = s.Of(s.FontSize(11), s.TextColor(s.Palette.TextMuted))
	trayCard     = s.Of(
		s.Padding(10),
		s.Gap(6),
		s.Radius(8),
		s.Background(s.Palette.Surface),
		s.BorderWidth(1),
		s.BorderColor(s.Palette.Border),
	)
	trayInfoRow = s.Of(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(8))
	trayKey     = s.Of(s.FontSize(12), s.TextColor(s.Palette.TextMuted), s.Width(s.Px(68)))
	trayValue   = s.Of(s.FontSize(12), s.FontWeight(s.Medium), s.Grow(1))
	trayActions = s.Of(s.Direction(s.Horizontal), s.Gap(8), s.Align(s.Center))
	trayFooter  = s.Of(s.Direction(s.Horizontal), s.Gap(8), s.Align(s.Center))
	trayMuted   = s.Of(s.FontSize(11), s.TextColor(s.Palette.TextMuted), s.Grow(1))
	trayGrowCol = s.Of(s.Grow(1), s.Gap(2))
)

func trayPanelStyle(vibrant bool) s.Attr {
	switch {
	case vibrant:
		return trayBox
	case runtime.GOOS == "windows":
		return s.Of(trayBox, s.Background(s.Palette.Surface))
	default:
		return s.Of(
			trayBox,
			s.Background(s.Palette.Surface),
			s.Radius(10),
			s.BorderWidth(1),
			s.BorderColor(s.Palette.Border),
		)
	}
}

func (m *TrayModel) labels() trayLabels { return labelsFor(m.snapshot.Get().Locale) }

func (m *TrayModel) toggleWindow() {
	snap := m.snapshot.Peek()
	if snap.WindowVisible {
		if m.actions.HideWindow != nil {
			m.actions.HideWindow()
		}
		snap.WindowVisible = false
	} else {
		if m.actions.ShowWindow != nil {
			m.actions.ShowWindow()
		}
		snap.WindowVisible = true
	}
	m.snapshot.Set(snap)
}

func (m *TrayModel) renderHeader() {
	mgui.Row().Style(trayHeader).Children(func() {
		mgui.Column().Style(trayGrowCol).Children(func() {
			mgui.Text(func() string { return m.labels().title }).Style(trayTitle)
			mgui.Text(func() string { return m.snapshot.Get().accountSummary() }).Style(traySubtitle)
		})
		mgui.Button(func() string { return m.labels().refresh }).OnClick(func() {
			if m.actions.Refresh != nil {
				next := m.actions.Refresh()
				m.snapshot.Set(next)
				m.notice.Set(labelsFor(next.Locale).refreshed)
			}
		})
	})
}

func renderInfoRow(key, value func() string) {
	mgui.Row().Style(trayInfoRow).Children(func() {
		mgui.Text(key).Style(trayKey)
		mgui.Text(value).Style(trayValue)
	})
}

func (m *TrayModel) renderSummaryCard() {
	mgui.Column().Style(trayCard).Children(func() {
		renderInfoRow(
			func() string { return m.labels().project },
			func() string { return m.snapshot.Get().projectSummary() },
		)
		renderInfoRow(
			func() string { return m.labels().model },
			func() string { return m.snapshot.Get().modelSummary() },
		)
		renderInfoRow(
			func() string { return m.labels().permissions },
			func() string { return m.snapshot.Get().accessSummary() },
		)
		renderInfoRow(
			func() string { return m.labels().tasks },
			func() string { return m.snapshot.Get().tasksSummary() },
		)
	})
}

func (m *TrayModel) renderActions() {
	mgui.Row().Style(trayActions).Children(func() {
		mgui.PrimaryButton(func() string { return m.snapshot.Get().windowActionLabel() }).
			OnClick(m.toggleWindow)
		mgui.Spacer()
		mgui.Button(func() string { return m.labels().syncNow }).
			Disabled(func() bool { return m.snapshot.Get().AccountStatus != "signedIn" }).
			OnClick(func() {
				if m.actions.SyncSettings != nil {
					m.actions.SyncSettings()
					m.notice.Set(labelsFor(m.snapshot.Peek().Locale).syncedNotice)
				}
			})
	})
}

func (m *TrayModel) renderFooter() {
	mgui.Row().Style(trayFooter).Children(func() {
		mgui.Text(func() string {
			if msg := m.notice.Get(); msg != "" {
				return msg
			}
			return m.snapshot.Get().syncSummary()
		}).Style(trayMuted)
		mgui.Button(func() string { return m.labels().quit }).OnClick(func() {
			if m.actions.Quit != nil {
				m.actions.Quit()
			}
		})
	})
}

// View builds the reactive native UI tree for the tray popover.
func (m *TrayModel) View() {
	c := mgui.Current()
	c.Root().Style(s.Background(s.Transparent))
	vibrant := c.Vibrancy()

	mgui.Column().Style(s.Dynamic(func() s.Attr { return trayPanelStyle(vibrant.Get()) })).Children(func() {
		m.renderHeader()
		m.renderSummaryCard()
		m.renderActions()
		mgui.Divider()
		m.renderFooter()
	})
}
