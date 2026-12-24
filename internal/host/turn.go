package host

import (
	"context"
	"errors"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"kipivo-mygo/internal/agent"
)

// The caller supplies the workspace revision. Go assigns the run ID on admission.
type TurnRequest struct {
	Revision int
	Question string
	Locale   string
	Patch    bool
}

// Only the current turn owns the session until it hands control back to the
// workspace. No dialog, worker call or wait for cleanup runs under mu.
type turnManager struct {
	mu        sync.Mutex
	active    *turn
	draining  int
	prompting bool
	worker    session
}

type turn struct {
	runID        string
	revision     int
	cancel       context.CancelFunc
	done         chan struct{}
	job          job
	approved     bool
	history      []Exchange
	text, prompt string
}

func (m *turnManager) busy() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.active != nil || m.draining != 0
}

func (m *turnManager) begin(t *turn) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.active != nil || m.draining != 0 {
		return errBusy
	}
	// A denied prompt leaves the workspace revision unchanged. Each retry
	// still needs a distinct identity before the first approval can open.
	t.runID = randomID()
	m.active = t
	return nil
}

func (m *turnManager) stop(runID string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	t := m.active
	if t == nil || t.cancel == nil || runID == "" || t.runID != runID {
		return false
	}
	t.cancel()
	t.cancel = nil
	return true
}

// Once sealed, the result is final. Stop cannot acknowledge a cancellation
// that the caller would subsequently see as successful completion.
func (m *turnManager) seal(t *turn) {
	m.mu.Lock()
	t.cancel = nil
	m.mu.Unlock()
}

func (m *turnManager) finish(t *turn) {
	m.mu.Lock()
	m.active = nil
	close(t.done)
	m.mu.Unlock()
}

// Open and Close bar new reservations before canceling, then wait without
// the workspace lock so the active turn can finish its single commit.
func (m *turnManager) drain() func() {
	m.mu.Lock()
	m.draining++
	t := m.active
	if t != nil && t.cancel != nil {
		t.cancel()
	}
	m.mu.Unlock()
	if t != nil {
		<-t.done
	}
	return func() { m.mu.Lock(); m.draining--; m.mu.Unlock() }
}

func (m *turnManager) disconnect() {
	if m.worker != nil {
		m.worker.close()
		m.worker = nil
	}
}

func (h *Host) Stop(runID string) bool { return h.turns.stop(runID) }

func (w *workspace) preparePrompt(input TurnRequest) (string, string, error) {
	text := strings.TrimSpace(input.Question)
	if text == "" || !utf8.ValidString(text) || utf8.RuneCountInString(text) > maxPrompt {
		return "", "", errInvalid
	}
	if !w.folder.valid() {
		return "", "", errProject
	}
	if err := w.room(); err != nil {
		return "", "", err
	}
	if w.sources.label(w.current.Source) == "" {
		return "", "", errConfig
	}
	if !input.Patch {
		return text, text, nil
	}
	if !w.permissions.canPropose(w.current.Source) {
		return "", "", errAccess
	}
	prompt := text + patchInstruction
	if utf8.RuneCountInString(prompt) > maxPrompt {
		return "", "", errInvalid
	}
	return text, prompt, nil
}

func (h *Host) beginTurn(input TurnRequest, cancel context.CancelFunc) (*turn, error) {
	if err := h.lockMutation(input.Revision); err != nil {
		return nil, err
	}
	defer h.mu.Unlock()
	text, prompt, err := h.space.preparePrompt(input)
	if err != nil {
		if err == errProject {
			h.release()
		}
		return nil, err
	}
	w := &h.space
	source := w.current.Source
	t := &turn{
		revision: input.Revision, cancel: cancel, done: make(chan struct{}),
		text: text, prompt: prompt, history: w.current.messages, approved: w.externalApproved,
		job: job{
			program: w.sources.programs[source], runtime: h.runtime, folder: w.folder,
			source: source, rights: w.permissions, diff: w.diff, dialogs: h.dialogs, locale: input.Locale,
		},
	}
	if err := h.turns.begin(t); err != nil {
		return nil, err
	}
	return t, nil
}

// Native modal dialogs cannot always be dismissed programmatically. At most
// one can be outstanding. Cancel immediately and discard a late reply.
func (m *turnManager) confirm(ctx context.Context, ask func() bool) (bool, error) {
	m.mu.Lock()
	if m.prompting {
		m.mu.Unlock()
		return false, errBusy
	}
	m.prompting = true
	m.mu.Unlock()
	answer := make(chan bool, 1)
	go func() {
		ok := ctx.Err() == nil && ask()
		m.mu.Lock()
		m.prompting = false
		m.mu.Unlock()
		answer <- ok
	}()
	select {
	case <-ctx.Done():
		return false, errStopped
	case ok := <-answer:
		return ok, nil
	}
}

func (m *turnManager) authorize(ctx context.Context, t *turn, driver agentDriver) error {
	if ctx.Err() != nil {
		return errStopped
	}
	j := t.job
	if driver.validate == nil {
		return nil
	}
	if !driver.validate(j.program) {
		return driver.invalid
	}
	if t.approved {
		return nil
	}
	accepted, err := m.confirm(ctx, func() bool {
		return j.dialogs.Confirm(ctx, driver.prompt, j.locale, j.folder.path, j.program.path)
	})
	if err != nil {
		return err
	}
	if ctx.Err() != nil {
		return errStopped
	}
	if !accepted {
		return errAccess
	}
	if !j.folder.valid() || !driver.validate(j.program) {
		return errGone
	}
	t.approved = true
	return nil
}

// Reconnect only before a request. Never replay a partially executed turn.
func (m *turnManager) connect(ctx context.Context, t *turn, driver agentDriver) error {
	if m.worker != nil && !m.worker.alive() {
		m.disconnect()
	}
	if ctx.Err() != nil {
		return errStopped
	}
	if m.worker != nil {
		return nil
	}
	worker, err := driver.start(t.job)
	if err != nil {
		return err
	}
	m.worker = worker
	t.prompt = withHistory(t.history, t.prompt)
	return nil
}

func (h *Host) Send(ctx context.Context, input TurnRequest, emit func(TurnEvent) error) (State, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Minute)
	defer cancel()
	t, err := h.beginTurn(input, cancel)
	if err != nil {
		return State{}, err
	}
	defer h.turns.finish(t)
	publish := func(event Event) error {
		if emit == nil {
			return nil
		}
		return emit(TurnEvent{RunID: t.runID, Event: event})
	}
	// Give the caller a cancellation target before any dialog or launch.
	if err := publish(Event{Type: "started"}); err != nil {
		h.turns.seal(t)
		return State{}, errWorker
	}
	if err := h.turns.prepare(ctx, t); err != nil {
		if err == errCLI {
			h.mu.Lock()
			h.space.revoke()
			h.mu.Unlock()
		}
		return State{}, err
	}
	return h.commitTurn(t, h.turns.execute(ctx, t, publish))
}

// Failed preparation never consumes the draft or appends a partial exchange.
func (m *turnManager) prepare(ctx context.Context, t *turn) error {
	driver := driverFor(t.job.source)
	err := m.authorize(ctx, t, driver)
	if err == nil {
		err = m.connect(ctx, t, driver)
	}
	if err == nil && ctx.Err() == nil {
		return nil
	}
	m.seal(t)
	if ctx.Err() != nil {
		m.disconnect()
		return errStopped
	}
	if err == errCLI {
		m.disconnect()
	}
	return err
}

type turnResult struct {
	exchange Exchange
	usage    Event
}

func (m *turnManager) execute(ctx context.Context, t *turn, emit func(Event) error) *turnResult {
	stream := agent.NewTranscript(emit)
	err := m.worker.ask(ctx, t.prompt, stream.Add)
	m.seal(t)
	ctxErr := ctx.Err()
	reply, err := stream.Finish(err)
	tr := &turnResult{
		exchange: Exchange{Question: t.text, Answer: reply.Answer, Steps: reply.Steps},
		usage:    reply.Usage,
	}
	// Only a cooperative stop from a persistent provider leaves a reusable session.
	if (err != nil || ctxErr != nil) && (err != errStopped || cliSource(t.job.source)) {
		m.disconnect()
	}
	tr.complete(t.job, ctxErr, err)
	return tr
}

func (tr *turnResult) complete(j job, ctxErr, err error) {
	switch {
	case errors.Is(ctxErr, context.DeadlineExceeded):
		tr.exchange.Error = "TIMEOUT"
	case ctxErr != nil:
		tr.exchange.Error = errStopped.Error()
	case err != nil:
		switch err {
		case errWorker, errConfig, errLimit, errStopped, errACP, errCLI:
			tr.exchange.Error = err.Error()
		default:
			tr.exchange.Error = errWorker.Error()
		}
	case j.rights.canPropose(j.source):
		tr.exchange.Proposals, _ = proposals(tr.exchange.Answer)
	}
}

func (c *conversation) record(tr *turnResult) {
	if tr.exchange.Error == "" {
		c.usage = tr.usage
	}
	if len(c.messages) == 0 {
		title := strings.Join(strings.Fields(tr.exchange.Question), " ")
		if runes := []rune(title); len(runes) > 62 {
			title = string(runes[:62]) + "…"
		}
		c.Title = title
	}
	c.size += tr.exchange.memory()
	c.messages = append(c.messages, tr.exchange)
}

func (h *Host) commitTurn(t *turn, tr *turnResult) (State, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.space.current == nil || h.space.version != t.revision {
		return State{}, errGone
	}
	h.space.externalApproved = t.approved
	h.space.current.record(tr)
	h.space.noteTurn()
	h.remember()
	h.space.version++
	return h.snapshot(), nil
}
