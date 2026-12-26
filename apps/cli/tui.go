package main

import (
	"bytes"
	"context"
	"io"
	"strings"
	"sync"

	"charm.land/bubbles/v2/textarea"
	"charm.land/bubbles/v2/textinput"
	tea "charm.land/bubbletea/v2"
	"kipivo-mygo/internal/host"
)

type snapshot struct {
	project, model, mode string
	profiles             []host.Profile
	usage                host.Event
	hasDraft, canUndo    bool
}

func (c *client) snapshot() snapshot {
	return snapshot{project: c.state.Project, model: c.state.Active.Label, mode: c.mode,
		profiles: append([]host.Profile(nil), c.state.Profiles...), usage: c.state.Usage,
		hasDraft: c.draft != nil, canUndo: c.state.LastWrite != nil && !c.state.LastWrite.Undone}
}

type confirmation struct {
	text  string
	reply chan bool
	lines []string
}
type result struct {
	state  snapshot
	output string
	failed bool
}
type operation func(context.Context) error
type screen struct {
	ctx                  context.Context
	client               *client
	state                snapshot
	input                textarea.Model
	field                textinput.Model
	connectStep          int
	provider             host.ProviderInput
	width, height        int
	history              []string
	cursor               int
	pending              string
	menu                 []entry
	picker               string
	selected             int
	messages             chan tea.Msg
	cancel               context.CancelFunc
	work                 sync.WaitGroup
	dialog               *confirmation
	offset               int
	stream, step, notice string
}

func (c *client) startTUI(ctx context.Context) error {
	if err := c.open(ctx); err != nil {
		return err
	}
	c.inTUI = true
	defer func() { c.inTUI = false }()
	inner, stop := context.WithCancel(ctx)
	ui := newScreen(inner, c)
	program := tea.NewProgram(ui, tea.WithContext(inner), tea.WithInput(c.in), tea.WithOutput(c.out), tea.WithoutSignalHandler())
	_, err := program.Run()
	stop()
	ui.work.Wait()
	if ctx.Err() != nil {
		return ctx.Err()
	}
	return err
}

func newScreen(ctx context.Context, c *client) *screen {
	input := textarea.New()
	input.ShowLineNumbers = false
	input.Prompt = "› "
	input.Placeholder = c.tr("Ask anything, or type / for commands", "输入问题，或键入 / 查看命令")
	input.CharLimit = 16000
	input.MaxHeight = 6
	input.SetWidth(78)
	input.SetHeight(1)
	return &screen{ctx: ctx, client: c, state: c.snapshot(), input: input, width: 80, height: 24}
}

func (m *screen) Init() tea.Cmd {
	return tea.Batch(m.input.Focus(), m.begin(func(ctx context.Context) error {
		c := m.client
		mode := c.mode
		c.mode = "ask"
		if err := c.project(ctx); err != nil {
			return err
		}
		if c.model != "" || len(c.state.Profiles) > 0 {
			if err := c.selectModel(ctx, c.model); err != nil {
				return err
			}
		}
		if mode == "auto" && len(c.state.Profiles) == 0 {
			return noModel
		}
		return c.setMode(ctx, mode)
	}))
}

func (m *screen) listen() tea.Cmd {
	messages, ctx := m.messages, m.ctx
	return func() tea.Msg {
		select {
		case msg := <-messages:
			return msg
		case <-ctx.Done():
			return nil
		}
	}
}

// The event loop never blocks on Pi or a Host approval. A single operation
// owns the client until it publishes a result, including on cancellation.
func (m *screen) begin(op operation) tea.Cmd {
	ctx, cancel := context.WithCancel(m.ctx)
	messages := make(chan tea.Msg, 32)
	m.messages, m.cancel = messages, cancel
	m.stream, m.step, m.notice = "", "", ""
	m.input.Blur()
	c := m.client
	m.work.Go(func() {
		prevOut, prevErr, prevPrompt, prevEmit := c.out, c.errOut, c.prompt, c.emit
		var buf bytes.Buffer
		c.out, c.errOut = &buf, io.Discard
		c.prompt = func(q context.Context, s string) bool {
			d := confirmation{text: s, reply: make(chan bool, 1)}
			select {
			case messages <- d:
			case <-q.Done():
				return false
			case <-ctx.Done():
				return false
			}
			select {
			case ok := <-d.reply:
				return ok && ctx.Err() == nil && q.Err() == nil
			case <-q.Done():
				return false
			case <-ctx.Done():
				return false
			}
		}
		c.emit = func(e host.Event) {
			select {
			case messages <- e:
			case <-ctx.Done():
			}
		}
		err := op(ctx)
		c.out, c.errOut, c.prompt, c.emit = prevOut, prevErr, prevPrompt, prevEmit
		if ctx.Err() != nil {
			err = ctx.Err()
		}
		if err != nil {
			_, message := c.diagnostic(err)
			buf.WriteString(message)
		}
		final := result{state: c.snapshot(), output: safe(strings.TrimRight(buf.String(), "\r\n")), failed: err != nil}
		select {
		case messages <- final:
		case <-m.ctx.Done():
		}
	})
	return m.listen()
}

func (m *screen) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	switch v := msg.(type) {
	case tea.WindowSizeMsg:
		m.width, m.height = max(v.Width, 10), max(v.Height, 5)
		m.resize()
		if m.dialog != nil {
			m.wrapDialog()
		}
		return m, nil
	case result:
		if m.cancel != nil {
			m.cancel()
		}
		m.cancel, m.dialog, m.messages = nil, nil, nil
		m.state, m.stream, m.step = v.state, "", ""
		if v.failed {
			m.notice = v.output
			return m, m.input.Focus()
		}
		if v.output == "" {
			return m, m.input.Focus()
		}
		return m, tea.Batch(m.input.Focus(), tea.Println(m.formatAnswer(v.output)))
	case confirmation:
		m.dialog = &v
		m.wrapDialog()
		return m, m.listen()
	case host.Event:
		switch v.Type {
		case "delta":
			m.stream += safe(v.Text)
		case "replace":
			m.stream = safe(v.Text)
		case "step", "change":
			m.step = safe(strings.TrimSpace(v.Kind + " " + v.Status + " " + v.Text))
		case "usage":
			m.state.usage = v
		}
		if len(m.stream) > 16384 {
			m.stream = strings.ToValidUTF8(m.stream[len(m.stream)-8192:], "")
		}
		return m, m.listen()
	case tea.KeyPressMsg:
		if m.dialog != nil {
			return m, m.dialogKey(v.String())
		}
		if m.cancel != nil {
			if v.String() == "ctrl+c" || v.String() == "esc" {
				m.cancel()
			}
			return m, nil
		}
		if m.connectStep != 0 {
			return m, m.connectKey(v)
		}
		if handled, cmd := m.key(v.String()); handled {
			return m, cmd
		}
	case tea.PasteMsg:
		if m.cancel != nil {
			return m, nil
		}
		v.Content = safe(v.Content)
		msg = v
	}
	if m.cancel != nil {
		return m, nil
	}
	var cmd tea.Cmd
	if m.connectStep != 0 {
		m.field, cmd = m.field.Update(msg)
	} else {
		before := m.input.Value()
		m.input, cmd = m.input.Update(msg)
		if before != m.input.Value() {
			m.resize()
			m.suggest()
		}
	}
	return m, cmd
}

func (m *screen) resize() {
	m.field.SetWidth(max(5, m.width-5))
	m.input.SetWidth(m.width - 2)
	rows := 0
	for _, line := range strings.Split(m.input.Value(), "\n") {
		rows += 1 + displayWidth(line)/max(1, m.width-5)
	}
	m.input.SetHeight(min(rows, 6, max(1, m.height/3)))
}

// Rewrap large diffs only when the question or terminal width changes.
func (m *screen) wrapDialog() {
	m.dialog.lines = strings.Split(m.wrap(m.dialog.text), "\n")
	m.offset = 0
}

func (m *screen) dialogKey(key string) tea.Cmd {
	last := max(0, len(m.dialog.lines)-max(1, m.height-4))
	switch key {
	case "up", "k":
		m.offset = max(0, m.offset-1)
	case "down", "j":
		m.offset = min(last, m.offset+1)
	case "pgup":
		m.offset = max(0, m.offset-max(1, m.height-6))
	case "pgdown":
		m.offset = min(last, m.offset+max(1, m.height-6))
	case "home":
		m.offset = 0
	case "end":
		m.offset = last
	case "ctrl+c", "esc", "n", "N", "enter", "y", "Y":
		if key == "ctrl+c" {
			m.cancel()
		}
		m.dialog.reply <- key == "y" || key == "Y"
		m.dialog = nil
	}
	return nil
}
