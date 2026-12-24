package main

import (
	"os/exec"
	"strings"
	"testing"
)

// The WebView runtime stays behind internal/window, so it can be replaced
// without touching host logic, the IPC surface or the page. bridgeprobe is a
// fixture for the runtime's raw transport, which that package deliberately
// does not expose.
func TestRuntimeStaysBehindWindowPackage(t *testing.T) {
	out, err := exec.Command("go", "list", "-trimpath", "-buildvcs=false", "-f", `{{.ImportPath}}|{{join .Imports " "}}`, "kipivo-mygo/apps/desktop/...", "kipivo-mygo/internal/...").Output()
	if err != nil {
		t.Fatalf("package list unavailable: %v", err)
	}
	allowed := map[string]bool{
		"kipivo-mygo/internal/window":              true,
		"kipivo-mygo/apps/desktop/cmd/bridgeprobe": true,
	}
	agentChecked := false
	for _, line := range strings.Split(strings.TrimSpace(string(out)), "\n") {
		name, imports, ok := strings.Cut(line, "|")
		if !ok {
			t.Fatalf("unexpected package line %q", line)
		}
		if name == "kipivo-mygo/internal/agent" {
			agentChecked = true
			for _, dep := range strings.Fields(imports) {
				root, _, _ := strings.Cut(dep, "/")
				if strings.Contains(root, ".") || root == "kipivo-mygo" || root == "os" || root == "syscall" || root == "net" {
					t.Errorf("agent stream processing must stay independent of processes, networking and adapters: %s", dep)
				}
			}
		}
		if strings.Contains(imports, "github.com/egoist/mygo") && !allowed[name] {
			t.Errorf("%s imports the WebView runtime directly", name)
		}
	}
	if !agentChecked {
		t.Error("missing agent package")
	}
}
