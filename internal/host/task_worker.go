package host

import (
	"context"
	"sync"
	"time"
)

// The worker owns a single service lock. Queue transactions end before execution.
type taskWorker struct {
	store   taskStore
	execute func(context.Context, savedTask) (string, error)
}

func (w taskWorker) run(ctx context.Context) error {
	unlock, err := w.store.lockService()
	if err == errBusy {
		return nil
	}
	if err != nil {
		return err
	}
	release := sync.OnceFunc(unlock)
	defer release()
	for initial := true; ctx.Err() == nil; initial = false {
		next, wait, err := w.claim(initial, release)
		switch {
		case err != nil:
			return err
		case next != nil:
			if err := w.runTask(ctx, *next); err != nil {
				return err
			}
		case wait > 0:
			select {
			case <-ctx.Done():
				return nil
			case <-time.After(wait):
			}
		default:
			return nil
		}
	}
	return nil
}

func (w taskWorker) claim(initial bool, release func()) (*savedTask, time.Duration, error) {
	var next *savedTask
	var wait time.Duration
	err := w.store.edit(func(q *queue) (bool, error) {
		// Never replay a request that may already have been billed.
		recovered := initial && q.recoverInterrupted()
		next, wait = q.claim(time.Now().UnixMilli())
		if next == nil && wait == 0 {
			// Release under the queue lock so a concurrent enqueue cannot miss the exit.
			release()
		}
		return recovered || next != nil, nil
	})
	return next, wait, err
}

func (w taskWorker) runTask(parent context.Context, t savedTask) error {
	ctx, cancel := context.WithTimeout(parent, 10*time.Minute)
	defer cancel()
	var watcher sync.WaitGroup
	watcher.Go(func() { w.watch(ctx, cancel, t) })
	answer, err := w.execute(ctx, t)
	// Take the outcome before stopping our own watcher.
	result := taskResult{answer: answer, runErr: err, ctxErr: ctx.Err()}
	cancel()
	watcher.Wait()
	return w.store.finish(t, result)
}

func (w taskWorker) watch(ctx context.Context, cancel context.CancelFunc, t savedTask) {
	ticker := time.NewTicker(250 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			q, err := w.store.snapshot()
			if err != nil || !q.running(t) {
				cancel()
				return
			}
		}
	}
}
