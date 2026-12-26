package main

import (
	"context"
	"strings"

	"charm.land/bubbles/v2/textinput"
	tea "charm.land/bubbletea/v2"
	"kipivo-mygo/internal/host"
)

func (m *screen) suggest() {
	m.menu, m.picker, m.selected = nil, "", 0
	value := m.input.Value()
	if !strings.HasPrefix(value, "/") || strings.ContainsAny(value, " \n\t") {
		return
	}
	for _, e := range m.client.menu() {
		if strings.HasPrefix("/"+e.value, value) {
			if "/"+e.value == value {
				m.selected = len(m.menu)
			}
			m.menu = append(m.menu, e)
		}
	}
}

func (m *screen) setLine(value string) {
	m.input.SetValue(value)
	m.input.CursorEnd()
	m.resize()
	m.suggest()
}

func (m *screen) key(key string) (bool, tea.Cmd) {
	switch key {
	case "ctrl+c", "ctrl+d":
		if m.input.Value() == "" {
			return true, tea.Quit
		}
		m.setLine("")
		m.cursor = len(m.history)
		return true, nil
	case "esc":
		if len(m.menu) > 0 {
			m.menu = nil
			m.picker = ""
		} else {
			m.setLine("")
			m.cursor = len(m.history)
		}
		m.notice = ""
		return true, nil
	case "tab", "shift+tab":
		if len(m.menu) == 0 {
			return true, nil
		}
		if m.picker != "" {
			m.selected = (m.selected + 1) % len(m.menu)
			return true, nil
		}
		m.setLine("/" + m.menu[m.selected].value + " ")
		return true, nil
	case "up", "down":
		step := 1
		if key == "up" {
			step = -1
		}
		if len(m.menu) > 0 {
			m.selected = (m.selected + len(m.menu) + step) % len(m.menu)
			return true, nil
		}
		if m.input.LineCount() > 1 {
			return false, nil
		}
		if m.cursor == len(m.history) {
			m.pending = m.input.Value()
		}
		m.cursor = max(0, min(len(m.history), m.cursor+step))
		if m.cursor == len(m.history) {
			m.setLine(m.pending)
		} else {
			m.setLine(m.history[m.cursor])
		}
		return true, nil
	case "alt+enter", "ctrl+j", "shift+enter":
		if m.picker == "" {
			m.input.InsertString("\n")
			m.resize()
			m.suggest()
		}
		return true, nil
	case "enter":
		line := strings.TrimSpace(m.input.Value())
		if len(m.menu) > 0 {
			if m.picker != "" {
				line = "/" + m.picker + " " + m.menu[m.selected].value
			} else {
				line = "/" + m.menu[m.selected].value
			}
		}
		return true, m.submit(line)
	}
	return m.picker != "", nil
}

func (m *screen) submit(line string) tea.Cmd {
	m.notice = ""
	m.setLine("")
	m.cursor = len(m.history)
	m.pending = ""
	c := m.client
	switch line {
	case "":
		return nil
	case "/exit", "/quit":
		return tea.Quit
	case "/connect":
		return m.askField(1)
	case "/model":
		if len(m.state.profiles) == 0 {
			return m.askField(1)
		}
		m.picker = "model"
		for _, p := range m.state.profiles {
			m.menu = append(m.menu, entry{p.ID, p.Name + " · " + p.Model})
		}
		return nil
	case "/mode":
		m.picker = "mode"
		m.menu = []entry{
			{"ask", c.tr("Ask only", "只读问答")},
			{"review", c.tr("Check each diff before applying", "先看差异，再决定是否应用")},
			{"auto", c.tr("Allow edits for this conversation", "授权本次对话修改文件")},
		}
		return nil
	}
	// Never keep slash commands or model setup in recall history.
	var echo tea.Cmd
	if !strings.HasPrefix(line, "/") {
		m.history = append(m.history, line)
		if len(m.history) > 30 {
			m.history = m.history[1:]
		}
		m.cursor = len(m.history)
		echo = tea.Println(m.formatQuestion(line))
	}
	return tea.Batch(echo, m.begin(func(ctx context.Context) error { return c.runLine(ctx, line) }))
}

func (m *screen) fieldTitle() string {
	tr := m.client.tr
	switch m.connectStep {
	case 1:
		return tr("Connection name", "连接名称")
	case 2:
		return tr("Model ID", "模型 ID")
	case 3:
		return tr("OpenAI-compatible base URL", "兼容 OpenAI 的接口地址")
	default:
		return tr("API key · hidden · leave blank for local models", "API 密钥 · 已隐藏 · 本地模型可留空")
	}
}

func (m *screen) askField(step int) tea.Cmd {
	m.input.Blur()
	m.connectStep = step
	m.field = textinput.New()
	m.field.Prompt = "› "
	m.field.CharLimit = 256
	switch step {
	case 1:
		m.field.Placeholder = m.client.tr("My assistant", "我的助手")
	case 2:
		m.field.Placeholder = "deepseek-chat"
	case 3:
		m.field.Placeholder = "https://api.deepseek.com/v1"
		m.field.CharLimit = 1024
	case 4:
		m.field.EchoMode = textinput.EchoPassword
		m.field.EchoCharacter = '•'
		m.field.CharLimit = 4096
	}
	m.resize()
	return m.field.Focus()
}

func (m *screen) clearFields() {
	m.connectStep = 0
	m.provider = host.ProviderInput{}
	m.field = textinput.Model{}
}

func (m *screen) connectKey(msg tea.KeyPressMsg) tea.Cmd {
	switch msg.String() {
	case "esc", "ctrl+c", "ctrl+d":
		m.clearFields()
		return m.input.Focus()
	case "enter":
		value := strings.TrimSpace(m.field.Value())
		if value == "" && m.connectStep != 4 {
			return nil
		}
		switch m.connectStep {
		case 1:
			m.provider.Name = value
		case 2:
			m.provider.Model = value
		case 3:
			m.provider.BaseURL = value
		case 4:
			provider := m.provider
			provider.Key = value
			provider.ContextWindow = 32768
			m.clearFields()
			c := m.client
			return m.begin(func(ctx context.Context) error {
				if err := c.saveModel(ctx, provider); err != nil {
					return err
				}
				if c.state.AllowWrite {
					return c.setMode(ctx, "ask")
				}
				c.mode = "ask"
				return nil
			})
		}
		return m.askField(m.connectStep + 1)
	}
	var cmd tea.Cmd
	m.field, cmd = m.field.Update(msg)
	return cmd
}
