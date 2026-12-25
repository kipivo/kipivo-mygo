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

func (w *workspace) setCLI(source string, next identity) {
	old := w.sources.programs[source]
	if next.path == old.path && (next.path == "" || old.trusted()) {
		return
	}
	w.replaceProgram(source, next)
}

// Never forward a conversation to a different external executable.
func (w *workspace) replaceProgram(source string, next identity) {
	for _, c := range w.chats {
		if c.Source == source {
			c.Source = sourceDetached
		}
	}
	w.sources.programs[source] = next
}

func (w *workspace) selectFallback() {
	if source := w.current.Source; source == "" || source == sourceDetached {
		w.startChat(w.defaultSourceID())
	}
}

func (h *Host) ConfigureTools(ctx context.Context, rev int, action, locale string) (State, error) {
	return h.change(rev, func() error {
		switch action {
		case "discover":
			h.space.setCLI(sourceCodex, findTool(sourceCodex, h.runtime.Codex))
			h.space.setCLI(sourcePiCLI, findTool(sourcePiCLI, h.runtime.Pi))
		case sourceCodex, sourcePiCLI:
			next, err := h.pickProgram(ctx, locale, errCLI)
			if err != nil || next.path == "" {
				return err
			}
			h.space.setCLI(action, next)
		case "remove-codex", "remove-pi":
			h.space.setCLI(strings.TrimPrefix(action, "remove-"), identity{})
		default:
			return errInvalid
		}
		h.space.selectFallback()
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
		h.space.replaceProgram(sourceACP, next)
		if remove {
			clearACP(h.runtime)
		} else {
			saveACP(h.runtime, next)
		}
		h.space.selectFallback()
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
		return h.space.applyProfiles(req, profiles)
	})
}

func (h *Host) TestProvider(ctx context.Context, rev int, req ProviderInput) (ProviderProbeResult, error) {
	if err := h.lockRevision(rev); err != nil {
		return ProviderProbeResult{}, err
	}
	valid := req.ID == "" || (!externalSource(req.ID) && h.space.sources.label(req.ID) != "")
	r := h.runtime
	h.mu.Unlock()
	if !valid {
		return ProviderProbeResult{}, errInvalid
	}
	return r.testProvider(ctx, req)
}

func (w *workspace) applyProfiles(req ProviderInput, profiles modelProfiles) error {
	if req.Type == "save" && len(profiles) == 0 {
		return errConfig
	}
	w.sources.profiles = profiles
	// Editing a model rotates its ID. Do not send an earlier transcript to a new endpoint.
	if req.Type == "save" {
		w.startChat(profiles[0].ID)
	} else if req.ID == w.current.Source {
		w.startChat(w.defaultSourceID())
	}
	return nil
}
