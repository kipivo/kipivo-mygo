package host

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"

	"kipivo-mygo/internal/agent"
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
	if filepath.Base(r.Profile) == "desktop" {
		app := filepath.Dir(filepath.Dir(r.Worker))
		target := filepath.Join(app, "MacOS", "Kipivo MyGo")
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
	cmd.Env = []string{"HOME=" + root, "PATH=/usr/bin:/bin", "CFFIXED_USER_HOME=" + root}
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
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
	store, err := r.taskStore()
	if err != nil {
		return err
	}
	worker := taskWorker{store: store, execute: r.executeTask}
	return worker.run(ctx)
}

func (r Runtime) executeTask(ctx context.Context, t savedTask) (string, error) {
	dir, err := t.resolveProject(r.Profile)
	if err != nil {
		return "", err
	}
	// A separate, read-only Pi process receives no foreground context or grants.
	worker, err := startPi(job{folder: dir, runtime: r, source: t.Provider})
	if err != nil {
		return "", err
	}
	defer worker.close()
	stream := agent.NewTranscript(nil)
	reply, err := stream.Finish(worker.ask(ctx, t.Goal, stream.Add))
	if err != nil {
		return "", err
	}
	return reply.Answer, nil
}
