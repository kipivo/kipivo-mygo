package host

import (
	"context"
	"encoding/json"
	"os"
	"strings"
)

type pi struct {
	lineWorker
	path     string
	sequence int
	artifact os.FileInfo
}

func startPi(j job) (session, error) {
	r := j.runtime
	if !j.folder.valid() || ensureProfile(r.Profile) != nil {
		return nil, errProject
	}
	mode := "readOnly"
	if j.rights.write {
		mode = "workspaceWrite"
	}
	env := []string{"HOME=" + r.Profile, "USERPROFILE=" + r.Profile, "KIPIVO_NATIVE_TOOLS=1"}
	if j.background {
		env = append(env, "KIPIVO_BACKGROUND=1")
	} else if r.terminalProfile != "" {
		env = append(env, "KIPIVO_LOCAL_TERMINAL=1")
	}
	if j.rights.browser != "" {
		env = append(env, "KIPIVO_BROWSER_HOST="+j.rights.browser)
	}
	if j.diff != nil {
		env = append(env, "KIPIVO_DIFF=1")
	}
	if !executable(r.Worker) {
		return nil, errRuntime
	}
	info, err := os.Lstat(r.Worker)
	if err != nil || !info.Mode().IsRegular() {
		return nil, errRuntime
	}
	c, err := launch(j.folder.path, env, r.Worker, mode, r.Profile)
	if err != nil {
		return nil, err
	}
	return &pi{lineWorker: c.lineWorker(1<<20, errWorker), path: r.Worker, artifact: info}, nil
}

// A development rebuild publishes a new inode. Reconnect only between turns.
func (p *pi) alive() bool {
	if !p.child.alive() {
		return false
	}
	info, err := os.Lstat(p.path)
	return err == nil && os.SameFile(info, p.artifact) && info.ModTime() == p.artifact.ModTime()
}

func (p *pi) ask(ctx context.Context, prompt sessionPrompt, emit func(Event) error) error {
	if !p.alive() {
		return errWorker
	}
	p.sequence++
	id := p.sequence
	payload := map[string]any{"id": id, "type": "prompt", "text": prompt.text, "provider": prompt.job.source}
	if prompt.job.instructions != "" {
		payload["instructions"] = prompt.job.instructions
	}
	call, _ := json.Marshal(payload)
	stop, _ := json.Marshal(map[string]any{"id": id, "type": "abort"})
	return p.request(ctx, call, stop, func() error {
		return p.read(ctx, id, tools{job: prompt.job, emit: emit})
	})
}

func (p *pi) read(ctx context.Context, id int, run tools) error {
	defer run.close()
	for p.lines.Scan() {
		line := p.lines.Text()
		if strings.HasPrefix(line, prefix) {
			result, err := run.handle(ctx, line)
			if err != nil {
				return err
			}
			if result != "" && p.write(result) != nil {
				return errWorker
			}
			continue
		}
		var frame struct {
			Event
			ID    int
			Error string
		}
		if json.Unmarshal([]byte(line), &frame) != nil || frame.ID != id || frame.Draft != nil || frame.Type == "task-draft" {
			return errWorker
		}
		if frame.Type == "done" {
			switch frame.Error {
			case "":
				return nil
			case "STOPPED":
				return errStopped
			case "KIPIVO_CONFIG":
				return errConfig
			case "KIPIVO_LIMIT":
				return errLimit
			default:
				return errWorker
			}
		}
		if ctx.Err() == nil {
			if err := run.emit(frame.Event); err != nil {
				return err
			}
		}
	}
	return errWorker
}
