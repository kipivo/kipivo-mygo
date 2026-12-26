package host

import (
	"context"
	"path/filepath"
	"slices"

	"kipivo-mygo/internal/diff"
)

const (
	sourceCodex    = "codex"
	sourcePiCLI    = "pi"
	sourceACP      = "acp"
	sourceDetached = "detached"
)

func cliSource(id string) bool      { return id == sourcePiCLI || id == sourceCodex }
func externalSource(id string) bool { return cliSource(id) || id == sourceACP }

type modelProfiles []Profile

func (profiles modelProfiles) find(id string) (Profile, bool) {
	for _, p := range profiles {
		if p.ID == id {
			return p, true
		}
	}
	return Profile{}, false
}

// External executables and built-in model profiles share the WebView selector.
// Only model profiles are eligible for provider edits and detached tasks.
type agentSources struct {
	programs map[string]identity
	profiles modelProfiles
}

func newAgentSources(r Runtime) agentSources {
	if r.terminalProfile != "" {
		return agentSources{}
	}
	agent := external(r.External)
	// An explicit launch override is never persisted.
	if agent.path == "" {
		agent = loadACP(r)
	}
	return agentSources{programs: map[string]identity{
		sourceCodex: external(r.Codex),
		sourcePiCLI: external(r.Pi),
		sourceACP:   agent,
	}}
}

func (s agentSources) label(id string) string {
	if path := s.programs[id].path; path != "" {
		switch id {
		case sourceCodex:
			return "Codex CLI"
		case sourcePiCLI:
			return "Pi CLI"
		case sourceACP:
			return filepath.Base(path)
		}
	}
	p, _ := s.profiles.find(id)
	return p.Name
}

func (s agentSources) defaultID() string {
	if len(s.profiles) > 0 {
		return s.profiles[0].ID
	}
	for _, id := range []string{sourceCodex, sourcePiCLI, sourceACP} {
		if s.label(id) != "" {
			return id
		}
	}
	return ""
}

func (s agentSources) accepts(req ProviderInput) bool {
	if req.Type != "save" && req.Type != "remove" {
		return false
	}
	if req.ID == "" {
		return req.Type == "save"
	}
	return !externalSource(req.ID) && s.label(req.ID) != ""
}

func (s agentSources) publish(state *State) {
	state.Profiles = slices.Clip(s.profiles)
	state.External = s.label(sourceACP)
	if path := s.programs[sourceCodex].path; path != "" {
		state.Codex = filepath.Base(path)
	}
	if path := s.programs[sourcePiCLI].path; path != "" {
		state.Pi = filepath.Base(path)
	}
}

// A session can serve multiple prompts. Pass the current grants, credentials
// and undo batch with each call, independent of the subprocess lifetime.
type sessionPrompt struct {
	text string
	job  job
}

type session interface {
	alive() bool
	ask(context.Context, sessionPrompt, func(Event) error) error
	close()
}

type access struct {
	write   bool
	browser string
}

// Apply the same policy when requesting a patch and when parsing a reply.
func (a access) canPropose(source string) bool { return !a.write && source != sourceACP }

type job struct {
	runtime         Runtime
	folder, program identity
	source          string
	accountSite     issuer
	accountToken    string
	background      bool
	task            *savedTask
	rights          access
	diff            diff.Counter
	writeBatch      *WriteBatch
	instructions    string
	// An external agent asks the user through the same native prompts the host
	// uses for its own actions.
	dialogs Dialogs
	locale  string
}

// Select the session factory and executable check together. Only a built-in
// provider uses the bundled worker without an external-program prompt.
type agentDriver struct {
	start    func(job) (session, error)
	validate func(identity) bool
	prompt   string
	invalid  error
}

func driverFor(source string) agentDriver {
	switch source {
	case sourceCodex:
		return cliDriver(startCodex)
	case sourcePiCLI:
		return cliDriver(startPiCLI)
	case sourceACP:
		return agentDriver{start: startACP, validate: identity.valid, prompt: "external", invalid: errACP}
	default:
		return agentDriver{start: startPi}
	}
}

func cliDriver(start func(job) (session, error)) agentDriver {
	return agentDriver{start: start, validate: identity.trusted, prompt: "cli", invalid: errCLI}
}
