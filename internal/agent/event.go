// Package agent turns provider updates into a bounded, public transcript.
// It has no dependency on desktop sessions, permissions or worker processes.
package agent

import "errors"

var (
	ErrCLI     = errors.New("CLI_FAILED")
	ErrStopped = errors.New("STOPPED")
	ErrLimit   = errors.New("KIPIVO_LIMIT")
	ErrWorker  = errors.New("KIPIVO_FAILED")
)

// Event is a single adapter update. Run IDs belong to the host's live channel.
type Event struct {
	Type      string `json:"type"`
	Text      string `json:"text,omitempty"`
	Kind      string `json:"kind,omitempty"`
	Status    string `json:"status,omitempty"`
	Sequence  int    `json:"sequence,omitempty"`
	Added     int    `json:"added,omitempty"`
	Removed   int    `json:"removed,omitempty"`
	Counted   bool   `json:"counted,omitempty"`
	Used      int    `json:"used,omitempty"`
	Window    int    `json:"window,omitempty"`
	Estimated bool   `json:"estimated,omitempty"`
}

// A tool row exposes its position and state. Provider-specific titles, inputs
// and output stay out of both the live view and saved activity.
func (e Event) publicStep() (Event, error) {
	if e.Sequence <= 0 {
		return Event{}, ErrWorker
	}
	switch e.Kind {
	case "list", "read", "search", "edit", "browser", "tool":
	default:
		e.Kind = "tool"
	}
	switch e.Status {
	case "running", "succeeded", "failed":
		return Event{Type: "step", Kind: e.Kind, Sequence: e.Sequence, Status: e.Status}, nil
	default:
		return Event{}, ErrWorker
	}
}

// StepIDs maps adapter-specific identifiers to public, per-prompt numbers.
type StepIDs[ID ~string] map[ID]int

func (steps StepIDs[ID]) Sequence(id ID) int {
	if steps[id] == 0 {
		steps[id] = len(steps) + 1
	}
	return steps[id]
}
