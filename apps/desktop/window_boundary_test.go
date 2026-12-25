package main

import (
	"os/exec"
	"strings"
	"testing"
)

func assertPureStdlib(t *testing.T, pkg string, imports []string) {
	t.Helper()
	for _, dep := range imports {
		root, _, _ := strings.Cut(dep, "/")
		if strings.Contains(root, ".") || root == "kipivo-mygo" || root == "os" || root == "syscall" || root == "net" {
			t.Errorf("%s must stay pure standard library without processes, networking or adapters: %s", pkg, dep)
		}
	}
}

func assertPureUI(t *testing.T, imports []string) {
	t.Helper()
	for _, dep := range imports {
		root, _, _ := strings.Cut(dep, "/")
		if dep == "github.com/egoist/mygo" || (strings.HasPrefix(dep, "github.com/egoist/mygo/") && dep != "github.com/egoist/mygo/ui" && dep != "github.com/egoist/mygo/style") {
			t.Errorf("internal/ui may import only mygo/ui and mygo/style, not %s", dep)
		}
		if strings.HasPrefix(dep, "kipivo-mygo/internal/host") || root == "os" || root == "syscall" || root == "net" {
			t.Errorf("internal/ui must remain a pure view package independent of host state, processes and networking: %s", dep)
		}
	}
}

func assertIsolatedBrowser(t *testing.T, imports []string) {
	t.Helper()
	for _, dep := range imports {
		if strings.HasPrefix(dep, "kipivo-mygo/internal/") || strings.HasPrefix(dep, "github.com/egoist/mygo") {
			t.Errorf("internal/browser must not depend on internal host/window packages or the WebView runtime: %s", dep)
		}
	}
}

// The WebView runtime stays behind internal/window, so it can be replaced
// without touching host logic, the IPC surface or the page. bridgeprobe is a
// fixture for the runtime's raw transport, which that package deliberately
// does not expose.
func TestRuntimeStaysBehindWindowPackage(t *testing.T) {
	out, err := exec.Command("go", "list", "-trimpath", "-buildvcs=false", "-f", `{{.ImportPath}}|{{join .Imports " "}}`, "kipivo-mygo/apps/desktop/...", "kipivo-mygo/internal/...").Output()
	if err != nil {
		t.Fatalf("package list unavailable: %v", err)
	}
	allowedRuntime := map[string]bool{
		"kipivo-mygo/internal/window":              true,
		"kipivo-mygo/apps/desktop/cmd/bridgeprobe": true,
	}
	required := map[string]bool{
		"kipivo-mygo/internal/agent":   false,
		"kipivo-mygo/internal/browser": false,
		"kipivo-mygo/internal/diff":    false,
		"kipivo-mygo/internal/ui":      false,
	}

	for _, line := range strings.Split(strings.TrimSpace(string(out)), "\n") {
		name, rawImports, ok := strings.Cut(line, "|")
		if !ok {
			t.Fatalf("unexpected package line %q", line)
		}
		imports := strings.Fields(rawImports)
		switch name {
		case "kipivo-mygo/internal/agent", "kipivo-mygo/internal/diff":
			required[name] = true
			assertPureStdlib(t, name, imports)
		case "kipivo-mygo/internal/ui":
			required[name] = true
			assertPureUI(t, imports)
		case "kipivo-mygo/internal/browser":
			required[name] = true
			assertIsolatedBrowser(t, imports)
		default:
			if strings.Contains(rawImports, "github.com/egoist/mygo") && !allowedRuntime[name] {
				t.Errorf("%s imports the WebView runtime directly", name)
			}
		}
	}
	for pkg, seen := range required {
		if !seen {
			t.Errorf("missing required package %s", pkg)
		}
	}
}
