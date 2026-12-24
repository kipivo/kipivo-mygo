package host

import (
	"encoding/json"
	"os"
	"path/filepath"
)

// The chosen ACP program is remembered like a saved model connection, but only
// as a path. Its identity is rechecked on every load and launch, so replacing
// the file behind the path never inherits the earlier trust.
const acpSettings = "acp.json"

func loadACP(r Runtime) identity {
	raw, err := loadPrivate(filepath.Join(r.Profile, acpSettings), 4096)
	if err != nil || len(raw) == 0 {
		return identity{}
	}
	var saved struct{ Path string }
	if json.Unmarshal(raw, &saved) != nil {
		return identity{}
	}
	return external(saved.Path)
}

func saveACP(r Runtime, agent identity) {
	if !agent.valid() || ensureProfile(r.Profile) != nil {
		return
	}
	raw, err := json.Marshal(struct{ Path string }{agent.path})
	if err != nil {
		return
	}
	unlock, err := fileLock(filepath.Join(r.Profile, acpSettings+".lock"), false)
	if err != nil {
		return
	}
	defer unlock()
	_ = atomicFile(filepath.Join(r.Profile, acpSettings), raw)
}

func clearACP(r Runtime) {
	_ = os.Remove(filepath.Join(r.Profile, acpSettings))
}
