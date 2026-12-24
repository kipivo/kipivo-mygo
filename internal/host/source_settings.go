package host

import (
	"context"
	"strings"
)

// A canceled picker returns an empty identity and leaves the selection intact.
func (h *Host) pickProgram(ctx context.Context, locale string, invalid error) (identity, error) {
	path, err := h.dialogs.Pick(ctx, false, locale)
	if err != nil || ctx.Err() != nil {
		return identity{}, errGone
	}
	if path == "" {
		return identity{}, nil
	}
	agent := external(path)
	if agent.path == "" {
		return identity{}, invalid
	}
	return agent, nil
}

func (h *Host) setCLI(source string, next identity) {
	old := h.space.sources.programs[source]
	if next.path == old.path && (next.path == "" || old.trusted()) {
		return
	}
	h.replaceProgram(source, next)
}

// Never forward a conversation to a different external executable.
func (h *Host) replaceProgram(source string, next identity) {
	w := &h.space
	if w.current.Source == source {
		h.release()
	}
	for _, c := range w.chats {
		if c.Source == source {
			c.Source = sourceDetached
		}
	}
	w.sources.programs[source] = next
}

func (h *Host) selectFallback() {
	if source := h.space.current.Source; source == "" || source == sourceDetached {
		h.fresh(h.space.sources.defaultID())
	}
}

func (h *Host) ConfigureTools(ctx context.Context, rev int, action, locale string) (State, error) {
	return h.change(rev, func() error {
		switch action {
		case "discover":
			h.setCLI(sourceCodex, findTool(sourceCodex, h.runtime.Codex))
			h.setCLI(sourcePiCLI, findTool(sourcePiCLI, h.runtime.Pi))
		case sourceCodex, sourcePiCLI:
			next, err := h.pickProgram(ctx, locale, errCLI)
			if err != nil || next.path == "" {
				return err
			}
			h.setCLI(action, next)
		case "remove-codex", "remove-pi":
			h.setCLI(strings.TrimPrefix(action, "remove-"), identity{})
		default:
			return errInvalid
		}
		h.selectFallback()
		return nil
	})
}

func (h *Host) External(ctx context.Context, rev int, locale string, remove bool) (State, error) {
	return h.change(rev, func() error {
		var next identity
		if !remove {
			var err error
			next, err = h.pickProgram(ctx, locale, errACP)
			if err != nil || next.path == "" {
				return err
			}
		}
		h.replaceProgram(sourceACP, next)
		if remove {
			clearACP(h.runtime)
		} else {
			saveACP(h.runtime, next)
		}
		h.selectFallback()
		return nil
	})
}

func (h *Host) Provider(ctx context.Context, rev int, req ProviderInput) (State, error) {
	return h.change(rev, func() error {
		if !h.space.sources.accepts(req) {
			return errInvalid
		}
		profiles, err := h.runtime.config(ctx, req)
		if err != nil {
			return err
		}
		h.space.sources.profiles = profiles
		if req.Type == "save" {
			// The worker rotates provider IDs on edit. Reusing the current conversation
			// with a different model endpoint could disclose its previous transcript.
			if len(profiles) == 0 {
				return errConfig
			}
			h.fresh(profiles[0].ID)
		} else if req.ID == h.space.current.Source {
			h.fresh(h.space.sources.defaultID())
		}
		return nil
	})
}
