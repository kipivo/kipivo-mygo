package host

import (
	"context"
	"errors"
	"strings"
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

// Capture only the selected program, grants and history under the workspace lock.
func (h *Host) captureTurn(input TurnRequest, cancel context.CancelFunc) (*turn, error) {
	w := &h.space
	text, prompt, err := w.preparePrompt(input)
	if err != nil {
		return nil, err
	}
	source := w.current.Source
	var writeBatch *WriteBatch
	if w.permissions.write {
		writeBatch = newWriteBatch(w.folder)
	}
	return &turn{
		revision: input.Revision, cancel: cancel, done: make(chan struct{}),
		text: text, prompt: prompt, history: w.current.messages, approved: w.externalApproved,
		job: job{
			runtime: h.runtime, dialogs: h.dialogs,
			program: w.sources.programs[source], folder: w.folder,
			source: source, accountSite: h.auth.site, accountToken: h.auth.token,
			rights: w.permissions, diff: w.diff, writeBatch: writeBatch,
			instructions: w.settings.CustomInstructions, locale: input.Locale,
		},
	}, nil
}

func (h *Host) beginTurn(input TurnRequest, cancel context.CancelFunc) (*turn, error) {
	if err := h.lockMutation(input.Revision); err != nil {
		return nil, err
	}
	defer h.mu.Unlock()
	t, err := h.captureTurn(input, cancel)
	if err != nil {
		if err == errProject {
			h.release()
		}
		return nil, err
	}
	if err := h.turns.begin(t); err != nil {
		return nil, err
	}
	return t, nil
}

func (h *Host) Send(ctx context.Context, input TurnRequest, emit func(TurnEvent) error) (State, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Minute)
	defer cancel()
	t, err := h.beginTurn(input, cancel)
	if err != nil {
		return State{}, err
	}
	defer h.turns.finish(t)
	result, err := h.turns.run(ctx, t, t.publisher(emit))
	if err != nil {
		if err == errCLI {
			h.mu.Lock()
			h.space.revoke()
			h.mu.Unlock()
		}
		return State{}, err
	}
	return h.commitTurn(ctx, t, result)
}

func (t *turn) publisher(emit func(TurnEvent) error) func(Event) error {
	return func(event Event) error {
		if emit == nil {
			return nil
		}
		return emit(TurnEvent{RunID: t.runID, Event: event})
	}
}

func (m *turnManager) run(ctx context.Context, t *turn, publish func(Event) error) (*turnResult, error) {
	// Give the caller a cancellation target before any dialog or launch.
	if err := publish(Event{Type: "started"}); err != nil {
		m.seal(t)
		return nil, errWorker
	}
	if err := m.prepare(ctx, t); err != nil {
		return nil, err
	}
	return m.execute(ctx, t, publish), nil
}

type turnResult struct {
	exchange Exchange
	usage    Event
}

func (m *turnManager) execute(ctx context.Context, t *turn, emit func(Event) error) *turnResult {
	stream := agent.NewTranscript(emit)
	err := m.worker.ask(ctx, sessionPrompt{text: t.prompt, job: t.job}, stream.Add)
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

func (h *Host) commitTurn(ctx context.Context, t *turn, tr *turnResult) (State, error) {
	// A second client may have removed or rotated a connection. Fetch the
	// latest picker entries outside the lock, then publish them with the turn.
	invalidated := tr.exchange.Error == errConfig.Error() && !externalSource(t.job.source)
	var profiles []Profile
	if invalidated {
		profiles, _ = t.job.runtime.config(ctx, ProviderInput{Type: "list"})
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.space.current == nil || h.space.version != t.revision {
		return State{}, errGone
	}
	if batch := t.job.writeBatch; batch != nil && len(batch.items) != 0 {
		h.lastWrite = batch
	}
	if invalidated {
		h.space.sources.profiles = profiles
		for _, chat := range h.space.chats {
			if chat.Source == t.job.source {
				chat.Source = sourceDetached
			}
		}
		h.space.revoke()
	} else {
		h.space.externalApproved = t.approved
	}
	h.space.current.record(tr)
	h.space.noteTurn()
	h.remember()
	return h.publish(), nil
}
