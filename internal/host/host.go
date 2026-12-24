package host

import (
	"context"
	"path/filepath"
	"strings"
	"sync"

	"kipivo-mygo/internal/browser"
)

type Dialogs struct {
	Browse  func(string) error
	Pick    func(context.Context, bool, string) (string, error)
	Confirm func(context.Context, string, string, string, string) bool
}

type Grant struct {
	Kind    string `json:"kind"`
	Enabled bool   `json:"enabled"`
	Domain  string `json:"domain"`
	Locale  string `json:"locale"`
}
type ChatRequest struct {
	Action string `json:"action"`
	ID     int    `json:"id"`
	Source string `json:"source"`
}

// Host coordinates the IPC boundary. Only workspace mutations need exclusive
// access. A running turn uses a captured job until it commits its reply.
type Host struct {
	mu        sync.Mutex
	space     workspace
	turns     turnManager
	auth      deviceAccount
	terminals terminalManager
	runtime   Runtime
	dialogs   Dialogs
}

func New(r Runtime, d Dialogs) *Host {
	return &Host{
		runtime: r, dialogs: d,
		space: newWorkspace(r),
		auth:  deviceAccount{site: issuer(siteOrigin(r.Site, filepath.Base(r.Profile) != "desktop")), runtime: r, dialogs: d},
	}
}

func (h *Host) snapshot() State { return h.space.snapshot(h.auth.public()) }
func (h *Host) fresh(source string) {
	h.release()
	h.space.startChat(source)
}

func (h *Host) release() {
	h.turns.disconnect()
	h.space.revoke()
}

// Invalidate outstanding login and turn requests before taking the workspace
// lock. Clear any login started concurrently while the page was closing.
func (h *Host) beginReset() func() {
	h.auth.flow.Store(nil)
	resume := h.turns.drain()
	h.mu.Lock()
	h.auth.flow.Store(nil)
	h.release()
	h.terminals.reset()
	return func() {
		h.mu.Unlock()
		resume()
	}
}

// Reopening the page invalidates every grant, including a pending reply.
func (h *Host) Open(ctx context.Context) (State, error) {
	finish := h.beginReset()
	defer finish()
	profiles, err := h.runtime.config(ctx, ProviderInput{Type: "list"})
	if err != nil {
		return State{}, err
	}
	h.space.sources.profiles = profiles
	if !h.space.folder.valid() {
		h.space.folder = identity{}
	}
	epoch := h.auth.info.Epoch
	h.auth.refresh(ctx)
	h.resetAccountIfChanged(epoch)
	if h.space.current == nil {
		h.loadLibrary()
		h.runtime.reconnectService()
		h.fresh(h.space.sources.defaultID())
	}
	h.space.version++
	return h.snapshot(), nil
}

func (h *Host) Close() {
	finish := h.beginReset()
	defer finish()
	h.space.clearProject()
	h.auth.token = ""
	h.auth.info = AccountInfo{Epoch: h.auth.info.Epoch + 1}
	h.auth.accountID = ""
	h.space.sources.profiles = nil
	h.space.version++
}

// The caller holds mu on success. Never retain a checked revision across a
// dialog without rechecking it immediately before the side effect.
func (h *Host) lockRevision(rev int) error {
	if !h.mu.TryLock() {
		return errBusy
	}
	if h.space.current == nil || h.space.version != rev {
		h.mu.Unlock()
		return errGone
	}
	return nil
}

func (h *Host) projectAt(rev int) (identity, error) {
	if err := h.lockRevision(rev); err != nil {
		return identity{}, err
	}
	defer h.mu.Unlock()
	return h.space.folder, nil
}

// Only one foreground operation can mutate the current workspace. Revisions
// reject stale UI events even when the request was delayed by another dialog.
func (h *Host) lockMutation(rev int) error {
	if err := h.lockRevision(rev); err != nil {
		return err
	}
	if h.turns.busy() {
		h.mu.Unlock()
		return errBusy
	}
	return nil
}

func (h *Host) change(rev int, f func() error) (State, error) {
	if err := h.lockMutation(rev); err != nil {
		return State{}, err
	}
	defer h.mu.Unlock()
	if err := f(); err != nil {
		return State{}, err
	}
	h.space.version++
	return h.snapshot(), nil
}
func (h *Host) Choose(ctx context.Context, rev int, locale string) (State, error) {
	return h.change(rev, func() error {
		path, err := h.dialogs.Pick(ctx, true, locale)
		if err != nil || ctx.Err() != nil {
			return errGone
		}
		if path == "" {
			return nil
		}
		folder, err := project(path, h.runtime.Profile)
		if err != nil {
			return err
		}
		if folder.path == h.space.folder.path && h.space.folder.valid() {
			return nil
		}
		if h.space.history.enabled && h.space.history.failed {
			return errStore
		}
		if !h.space.history.enabled && h.space.hasMessages() && !h.dialogs.Confirm(ctx, "switch", locale, folder.path, "") {
			return nil
		}
		if ctx.Err() != nil || !folder.valid() {
			return errProject
		}
		h.activateProject(folder)
		return nil
	})
}

func (h *Host) Chat(rev int, req ChatRequest) (State, error) {
	return h.change(rev, func() error {
		previous := h.space.current
		if err := h.space.changeChat(req); err != nil {
			return err
		}
		if previous != h.space.current {
			h.release()
		}
		if req.Action == "delete" {
			h.remember()
		}
		return nil
	})
}

func (g Grant) apply(next access, source string) (access, error) {
	switch g.Kind {
	case "write":
		next.write = g.Enabled
	case "browser":
		if cliSource(source) {
			return access{}, errAccess
		}
		next.browser = ""
		if g.Enabled {
			next.browser = strings.ToLower(strings.TrimSpace(g.Domain))
			if !validDomain(next.browser) || !browser.Available() {
				return access{}, errInvalid
			}
		}
	default:
		return access{}, errInvalid
	}
	return next, nil
}

func (h *Host) Grant(ctx context.Context, rev int, g Grant) (State, error) {
	return h.change(rev, func() error {
		if !h.space.folder.valid() {
			return errProject
		}
		source := h.space.current.Source
		if source == sourceACP || h.space.sources.label(source) == "" {
			return errAccess
		}
		next, err := g.apply(h.space.permissions, source)
		if err != nil || next == h.space.permissions {
			return err
		}
		warning := g.Kind
		if cliSource(source) {
			warning = source + "-write"
		}
		if g.Enabled && !h.dialogs.Confirm(ctx, warning, g.Locale, h.space.folder.path, next.browser) {
			return nil
		}
		if ctx.Err() != nil || !h.space.folder.valid() {
			return errGone
		}
		h.release()
		h.space.permissions = next
		return nil
	})
}
