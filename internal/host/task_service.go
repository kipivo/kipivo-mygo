package host

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"time"

	"kipivo-mygo/internal/agent"
	"kipivo-mygo/internal/diff"
)

const ServiceFlag = "--background-worker"

func (r Runtime) startService() error {
	// Only invoke this copy of the host. Runtime paths and storage are derived
	// independently at startup. No user text or credentials go on the command line.
	exe, err := os.Executable()
	if err != nil {
		return errTask
	}
	cmd := exec.Command(exe, ServiceFlag)
	root := filepath.Dir(filepath.Dir(r.Profile))
	if r.terminalProfile != "" {
		cmd = exec.Command(exe, ServiceFlag, r.terminalProfile)
		cmd.Dir = r.Profile
	} else if filepath.Base(r.Profile) == "desktop" {
		app := filepath.Dir(filepath.Dir(r.Worker))
		target := serviceTarget(app)
		if !executable(target) {
			return errTask
		}
		cmd = exec.Command(target, ServiceFlag)
		cmd.Dir = app
	} else if filepath.Base(r.Profile) == "development" {
		cmd.Dir = filepath.Dir(filepath.Dir(filepath.Dir(r.Worker)))
	} else {
		return errTask
	}
	cmd.Env = serviceEnv(root)
	// Preserve only the resolved Git installation for scheduled checkouts.
	// The Pi child receives its own minimal environment without this PATH.
	if git, err := gitBinary(); err == nil {
		cmd.Env = append(cmd.Env, "PATH="+filepath.Dir(git))
	}
	detach(cmd)
	if cmd.Start() != nil {
		return errTask
	}
	go func() { _ = cmd.Wait() }()
	return nil
}

func (r Runtime) reconnectService() {
	d, err := r.taskStore()
	if err != nil {
		return
	}
	q, err := d.snapshot()
	if err == nil && q.needsWorker() {
		_, _ = r.ensureService(d, true)
	}
}

func (r Runtime) ensureService(d taskStore, wake bool) (bool, error) {
	running, err := d.active()
	if err != nil || running || !wake {
		return running, err
	}
	err = r.startService()
	return err == nil, err
}

func (r Runtime) RunService(ctx context.Context) error {
	return r.runWorker(ctx, false)
}

// Serve keeps the same single worker alive when supervised in the foreground.
// The automatically detached worker still exits on an empty or paused queue.
func (r Runtime) Serve(ctx context.Context) error {
	if r.terminalProfile == "" || !executable(r.Worker) {
		return errRuntime
	}
	return r.runWorker(ctx, true)
}

func (r Runtime) runWorker(ctx context.Context, persistent bool) error {
	store, err := r.taskStore()
	if err != nil {
		return err
	}
	worker := taskWorker{store: store, execute: r.executeTask, persistent: persistent}
	return worker.run(ctx)
}

func (r Runtime) executeTask(ctx context.Context, t savedTask) (string, error) {
	dir, err := t.resolveProject(r.Profile)
	if err != nil {
		return "", err
	}
	// Never inherit a foreground grant, browser, account token or conversation.
	j := job{folder: dir, runtime: r, source: t.Provider, background: true}
	if t.RoutineID != "" || t.Zone != "" {
		// A fresh worker has no chat timestamp. Give relative requests such
		// as "yesterday" the approved calendar's local date, including on
		// a catch-up run. Only the validated zone and timestamps are added.
		if t.Start <= 0 || t.Zone == "" {
			return "", errInvalid
		}
		zone, err := TaskLocation(t.Zone)
		if err != nil {
			return "", errInvalid
		}
		kind := "Read-only scheduled run in "
		if t.Worktree != nil {
			kind = "Scheduled working copy run in "
		}
		date := "original scheduled date"
		if t.RoutineID != "" {
			date = "local run date"
		}
		j.instructions = kind + t.Zone + ". Local run time " + time.Now().In(zone).Format(time.RFC3339) + ". Original scheduled time " + time.UnixMilli(t.Start).In(zone).Format(time.RFC3339) + ". Use the " + date + " for relative dates."
	}
	if t.Worktree != nil || t.RoutineID != "" {
		// A scheduled profile may have been edited or removed since consent.
		// Check its immutable ID before allocating a branch or copying files.
		profiles, err := r.config(ctx, ProviderInput{Type: "list"})
		if err != nil {
			return "", err
		}
		if _, ok := modelProfiles(profiles).find(t.Provider); !ok {
			return "", errConfig
		}
	}
	if t.Worktree != nil {
		j.folder, err = r.provision(ctx, t)
		if err != nil {
			return "", err
		}
		worktree := *t.Worktree
		worktree.Attached = true
		t.Worktree, t.Checkout = &worktree, j.folder.reference()
		j.task = &t
		j.rights.write = true
		j.diff = diff.Count
	}
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	worker, err := startPi(j)
	if err != nil {
		return "", err
	}
	defer worker.close()
	stream := agent.NewTranscript(nil)
	reply, err := stream.Finish(worker.ask(ctx, sessionPrompt{text: t.Goal, job: j}, stream.Add))
	if err != nil {
		return "", err
	}
	if err := j.checkTaskCheckout(ctx); err != nil {
		return "", err
	}
	return reply.Answer, nil
}

// Validate both the Git linkage and the exact approved HEAD. Switching to
// another branch at the same commit must also stop the detached worker.
func (j job) checkTaskCheckout(ctx context.Context) error {
	if j.task == nil {
		if j.background && j.rights.write {
			return errWorktreeChanged
		}
		return nil
	}
	_, oid, err := j.runtime.checkCheckout(ctx, *j.task, false)
	if err != nil || oid != j.task.Worktree.Base || !j.folder.valid() || j.folder.reference() != j.task.Checkout {
		return errWorktreeChanged
	}
	return nil
}
