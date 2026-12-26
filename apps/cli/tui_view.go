package main

import (
	"fmt"
	"strings"

	tea "charm.land/bubbletea/v2"
	"charm.land/lipgloss/v2"
	"github.com/charmbracelet/x/ansi"
)

var (
	accent  = lipgloss.NewStyle().Bold(true).Foreground(lipgloss.Color("6"))
	muted   = lipgloss.NewStyle().Foreground(lipgloss.Color("8"))
	warning = lipgloss.NewStyle().Bold(true).Foreground(lipgloss.Color("3"))
)

func displayWidth(s string) int           { return ansi.StringWidth(s) }
func singleLine(s string) string          { return strings.Join(strings.Fields(safe(s)), " ") }
func (m *screen) clipped(s string) string { return ansi.Truncate(singleLine(s), m.width-2, "…") }
func (m *screen) wrap(s string) string {
	return ansi.Hardwrap(strings.ReplaceAll(safe(s), "\t", "    "), m.width-2, true)
}
func (m *screen) formatQuestion(s string) string { return accent.Render("›") + " " + m.wrap(s) }
func (m *screen) formatAnswer(s string) string   { return m.wrap(s) + "\n" }

func (m *screen) status() string {
	tr := m.client.tr
	model := m.state.model
	if len(m.state.profiles) == 0 {
		model = tr("No model", "未连接模型")
	}
	project := m.state.project
	if project == "" {
		project = tr("No folder", "未选择目录")
	}
	mode := m.state.mode
	if m.client.locale == "zh-CN" {
		mode = map[string]string{"ask": "只读", "review": "审阅", "auto": "自动写入"}[mode]
	}
	detail := strings.Join([]string{mode, project, model}, " · ")
	used := m.state.usage
	if used.Window > 0 {
		detail += fmt.Sprintf(" · %d%%", used.Used*100/used.Window)
	}
	label := "Kipivo"
	if m.width < 28 {
		label = "K"
	}
	return accent.Render(label) + "  " + ansi.Truncate(singleLine(detail), max(1, m.width-len(label)-3), "…")
}

func (m *screen) options() []string {
	n := min(6, len(m.menu), max(1, m.height-m.input.Height()-4))
	start := max(0, m.selected-n+1)
	rows := []string{}
	for i, e := range m.menu[start : start+n] {
		name := "/" + e.value + "  "
		if m.picker == "model" {
			name = ""
		} else if m.picker == "mode" {
			name = e.value + "  "
		}
		line := ansi.Truncate(singleLine(name+e.help), m.width-4, "…")
		if start+i == m.selected {
			line = accent.Render("› " + line)
		} else {
			line = "  " + line
		}
		rows = append(rows, line)
	}
	return rows
}

func (m *screen) approval() tea.View {
	lines := m.dialog.lines
	rows := max(1, m.height-4)
	first := min(m.offset, max(0, len(lines)-rows))
	last := min(first+rows, len(lines))
	title := m.client.tr("Confirm", "确认操作")
	if len(lines) > rows {
		title += fmt.Sprintf("  %d–%d/%d  ↑ ↓", first+1, last, len(lines))
	}
	hint := m.client.tr("y approve · n / Enter decline", "y 同意 · n 或回车拒绝")
	return tea.NewView(warning.Render(m.clipped(title)) + "\n" + strings.Join(lines[first:last], "\n") + "\n" + accent.Render(m.clipped(hint)))
}

func (m *screen) View() tea.View {
	if m.dialog != nil {
		return m.approval()
	}
	tr := m.client.tr
	rows := []string{m.status()}
	if m.connectStep > 0 {
		rows = append(rows, m.clipped(fmt.Sprintf("%d/4 · %s", m.connectStep, m.fieldTitle())), m.field.View(), muted.Render(m.clipped(tr("Enter continue · Esc cancel", "回车继续 · Esc 取消"))))
		return tea.NewView(strings.Join(rows, "\n"))
	}
	if m.cancel != nil {
		if m.stream != "" {
			lines := strings.Split(m.wrap(m.stream), "\n")
			rows = append(rows, lines[max(0, len(lines)-max(1, min(12, m.height-5))):]...)
		}
		step := m.step
		if step == "" {
			step = tr("Working…", "处理中…")
		}
		rows = append(rows, muted.Render(m.clipped("Ctrl+C · "+step)))
		return tea.NewView(strings.Join(rows, "\n"))
	}
	if m.notice != "" {
		lines := strings.Split(m.wrap(m.notice), "\n")
		rows = append(rows, warning.Render(strings.Join(lines[max(0, len(lines)-max(1, m.height-5)):], "\n")))
	}
	hint := tr("/ commands · Alt+Enter newline · Ctrl+C quit", "/ 命令 · Alt+Enter 换行 · Ctrl+C 退出")
	switch {
	case len(m.menu) > 0:
		rows = append(rows, m.options()...)
		hint = tr("↑ ↓ choose · Enter select · Tab complete · Esc close", "↑ ↓ 选择 · 回车确认 · Tab 补全 · Esc 关闭")
	case m.state.project == "":
		hint = tr("/project PATH  ·  Open a folder to begin", "/project 路径  ·  打开工作文件夹")
	case len(m.state.profiles) == 0:
		hint = tr("/connect  ·  Connect your first model", "/connect  ·  添加第一个模型")
	case m.state.hasDraft:
		hint = tr("/draft check schedule · /draft discard", "/draft 确认计划 · /draft discard 丢弃")
	case m.state.canUndo:
		hint = tr("/undo last edits · /changes inspect · / commands", "/undo 撤销 · /changes 查看变更 · / 命令")
	}
	if m.picker == "" {
		rows = append(rows, m.input.View())
	}
	rows = append(rows, muted.Render(m.clipped(hint)))
	return tea.NewView(strings.Join(rows, "\n"))
}
