package host

import (
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
)

func findTool(name, override string) identity {
	if override != "" {
		return external(override)
	}
	dirs := filepath.SplitList(os.Getenv("PATH"))
	if home, err := os.UserHomeDir(); err == nil && filepath.IsAbs(home) {
		for _, sub := range []string{".bun/bin", ".local/bin", "Library/pnpm", ".pi/agent/bin", ".npm-global/bin"} {
			dirs = append(dirs, filepath.Join(home, sub))
		}
		nodes, _ := filepath.Glob(filepath.Join(home, ".nvm/versions/node/*/bin"))
		slices.Reverse(nodes)
		dirs = append(dirs, nodes...)
	}
	dirs = append(dirs, "/opt/homebrew/bin", "/usr/local/bin")
	for _, dir := range dirs {
		if !filepath.IsAbs(dir) {
			continue
		}
		candidate := external(filepath.Join(dir, name+exeSuffix))
		if candidate.path != "" {
			return candidate
		}
	}
	return identity{}
}

func (f identity) trusted() bool {
	if !f.valid() || !executable(f.path) {
		return false
	}
	info, err := os.Stat(f.path)
	return err == nil && info.ModTime() == f.info.ModTime() && info.Size() == f.info.Size()
}

// Use the CLI's own on-disk login. Do not inherit unrelated service secrets,
// project-relative PATH entries or arbitrary Node startup hooks.
func toolEnv(j job) []string {
	var paths []string
	for _, p := range []string{j.program.path, j.runtime.RG} {
		if p != "" {
			paths = append(paths, filepath.Dir(p))
		}
	}
	for _, d := range filepath.SplitList(os.Getenv("PATH")) {
		if filepath.IsAbs(d) {
			paths = append(paths, d)
		}
	}
	if home, err := os.UserHomeDir(); err == nil && filepath.IsAbs(home) {
		for _, sub := range []string{".local/share/mise/shims", ".bun/bin", ".local/bin", "Library/pnpm", ".pi/agent/bin", ".npm-global/bin"} {
			paths = append(paths, filepath.Join(home, sub))
		}
		nodes, _ := filepath.Glob(filepath.Join(home, ".nvm/versions/node/*/bin"))
		slices.Reverse(nodes)
		paths = append(paths, nodes...)
	}
	if runtime.GOOS == "darwin" {
		paths = append(paths, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin")
	}
	env := []string{"PATH=" + strings.Join(paths, string(os.PathListSeparator)), "NO_COLOR=1"}
	for _, key := range []string{"HOME", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "TEMP", "TMP", "USER", "SHELL", "LOGNAME", "LANG", "TMPDIR", "LC_ALL", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY"} {
		if value, ok := os.LookupEnv(key); ok {
			env = append(env, key+"="+value)
		}
	}
	return env
}
