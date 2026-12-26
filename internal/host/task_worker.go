package host

import (
	"context"
	"os"
	"sync"
	"time"
)

// The worker owns a single service lock. Queue transactions end before execution.
type taskWorker struct {
	store      taskStore
	execute    func(context.Context, savedTask) (string, error)
	idleFile   os.FileInfo
	wakeAt     int64
	persistent bool
}

func (w taskWorker) run(ctx context.Context) error {
	unlock, err := w.store.lockService()
	if err == errBusy && !w.persistent {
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

func (w *taskWorker) claim(initial bool, release func()) (*savedTask, time.Duration, error) {
	// A routine can keep the service asleep for days. Queue commits
	// atomically replace the file. While its identity is unchanged poll
	// just the metadata, without rereading every saved instruction.
	if now := time.Now().UnixMilli(); !initial && w.idleFile != nil && w.wakeAt > now {
		info, err := os.Lstat(w.store.path("queue.json"))
		if err == nil && os.SameFile(info, w.idleFile) && info.ModTime() == w.idleFile.ModTime() && info.Size() == w.idleFile.Size() {
			return nil, time.Duration(min(w.wakeAt-now, 1000)) * time.Millisecond, nil
		}
	}
	w.idleFile = nil
	var next *savedTask
	var wait time.Duration
	err := w.store.edit(func(q *queue) (bool, error) {
		// Never replay a request that may already have been billed.
		recovered := initial && q.recoverInterrupted()
		now := time.Now().UnixMilli()
		changed := q.dispatchRoutine(now)
		next, wait = q.claim(now)
		if next == nil && !q.Paused {
			deadline := q.deadline()
			if deadline != 0 {
				wait = time.Duration(min(max(deadline-now, 1), 1000)) * time.Millisecond
				if !changed && !recovered && deadline > now+1000 {
					w.wakeAt = deadline
					w.idleFile, _ = os.Lstat(w.store.path("queue.json"))
				}
			}
		}
		if next == nil && wait == 0 {
			if w.persistent {
				wait = time.Second
				w.wakeAt = now + 60_000
				w.idleFile, _ = os.Lstat(w.store.path("queue.json"))
				return recovered || changed, nil
			}
			// Release under the queue lock so a concurrent enqueue cannot miss the exit.
			release()
		}
		return recovered || changed || next != nil, nil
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
