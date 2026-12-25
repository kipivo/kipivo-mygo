package host

import (
	"context"
	"slices"
	"time"
)

// These strings are shared by the on-disk queue and WebView task summaries.
const (
	taskQueued       = "queued"
	taskRunning      = "running"
	taskInterrupting = "interrupting"
	taskCanceling    = "canceling"
	taskInterrupted  = "interrupted"
	taskCanceled     = "canceled"
	taskDone         = "done"
	taskFailed       = "failed"

	maxOwnerTasks = 80
	maxQueueTasks = 256
)

type savedTask struct {
	Task
	Owner string
	projectRef
	Provider, Goal string
}

func (t savedTask) pending() bool {
	return t.Status == taskQueued || t.inFlight()
}

func (t savedTask) inFlight() bool {
	return t.Status == taskRunning || t.Status == taskCanceling || t.Status == taskInterrupting
}

func (t *savedTask) cancel() {
	if t.Status == taskQueued {
		t.mark(taskCanceled)
	} else {
		t.mark(taskCanceling)
	}
}

func (t *savedTask) recover() {
	if t.Status == taskCanceling {
		t.mark(taskCanceled)
	} else {
		t.mark(taskInterrupted)
	}
}

func (t *savedTask) mark(status string) { t.Status = status; t.Updated = time.Now().UnixMilli() }

type taskResult struct {
	answer string
	runErr error
	ctxErr error
}

// Explicit cancellation and pause take priority over a concurrent model reply.
func (t *savedTask) finish(paused bool, result taskResult) {
	switch {
	case t.Status == taskCanceling:
		t.mark(taskCanceled)
	case paused || t.Status == taskInterrupting || result.ctxErr == context.Canceled:
		t.mark(taskInterrupted)
	case result.ctxErr == context.DeadlineExceeded:
		t.fail("TIMEOUT")
	case result.runErr != nil:
		t.fail(taskErrorCode(result.runErr))
	default:
		t.mark(taskDone)
	}
}

func (t *savedTask) fail(code string) {
	t.mark(taskFailed)
	t.Error = code
}

// Never persist arbitrary messages from a provider or helper.
func taskErrorCode(err error) string {
	switch err {
	case errConfig, errLimit, errProject, errRuntime:
		return err.Error()
	default:
		return errWorker.Error()
	}
}

type queue struct {
	Paused bool
	Items  []savedTask
}

func (q *queue) index(owner, id string) int {
	return slices.IndexFunc(q.Items, func(t savedTask) bool { return t.ID == id && t.Owner == owner })
}

func (q *queue) list(owner string) TaskList {
	view := TaskList{Paused: q.Paused, Items: []Task{}}
	for n := len(q.Items) - 1; n >= 0; n-- {
		item := q.Items[n]
		if item.Owner == owner {
			view.Items = append(view.Items, item.Task)
		}
	}
	return view
}

func (q *queue) needsWorker() bool {
	return !q.Paused && slices.ContainsFunc(q.Items, savedTask.pending)
}

func (q *queue) running(t savedTask) bool {
	i := q.index(t.Owner, t.ID)
	return !q.Paused && i >= 0 && q.Items[i].Status == taskRunning
}

func (q *queue) clearCompleted(owner string) []string {
	var removed []string
	kept := q.Items[:0]
	for _, item := range q.Items {
		if item.Owner == owner && !item.pending() {
			removed = append(removed, item.ID)
			continue
		}
		kept = append(kept, item)
	}
	q.Items = kept
	return removed
}

// A nil claim with zero wait means idle. Equal deadlines keep insertion order.
func (q *queue) claim(now int64) (*savedTask, time.Duration) {
	if q.Paused {
		return nil, 0
	}
	next := q.earliest()
	if next == nil {
		return nil, 0
	}
	if delay := next.due() - now; delay > 0 {
		return nil, min(time.Duration(delay)*time.Millisecond, time.Second)
	}
	next.mark(taskRunning)
	claimed := *next // A long-running task must not retain the entire queue.
	return &claimed, 0
}

func (q *queue) earliest() *savedTask {
	var next *savedTask
	for i := range q.Items {
		t := &q.Items[i]
		if t.Status == taskQueued && (next == nil || t.due() < next.due()) {
			next = t
		}
	}
	return next
}

func (t savedTask) due() int64 { return max(t.Created, t.Start) }

func (q *queue) recoverInterrupted() bool {
	changed := false
	for n := range q.Items {
		if q.Items[n].inFlight() {
			q.Items[n].recover()
			changed = true
		}
	}
	return changed
}

func (q *queue) apply(owner string, r TaskRequest, next savedTask) (int, error) {
	i := q.index(owner, r.ID)
	if r.ID != "" && i < 0 {
		return -1, errTask
	}
	switch r.Action {
	case "list":
	case "create", "retry":
		if r.Action == "retry" && (i < 0 || q.Items[i].pending()) {
			return -1, errTask
		}
		return q.enqueue(owner, next)
	case "cancel":
		if i < 0 || !q.Items[i].pending() {
			return -1, errTask
		}
		q.Items[i].cancel()
	case "delete":
		if i < 0 || q.Items[i].pending() {
			return -1, errTask
		}
		q.Items = slices.Delete(q.Items, i, i+1)
		return -1, nil
	case "pause":
		return i, q.pause(owner)
	case "start":
		q.Paused = false
	default:
		return -1, errInvalid
	}
	return i, nil
}

func (q *queue) enqueue(owner string, next savedTask) (int, error) {
	count := 0
	for _, item := range q.Items {
		if item.Owner == owner {
			count++
		}
	}
	if count >= maxOwnerTasks || len(q.Items) >= maxQueueTasks {
		return -1, errLimit
	}
	q.Items = append(q.Items, next)
	return len(q.Items) - 1, nil
}

func (q *queue) pause(owner string) error {
	for _, t := range q.Items {
		if t.Owner != owner && t.pending() {
			return errOtherOwner
		}
	}
	for n := range q.Items {
		if q.Items[n].Status == taskRunning {
			q.Items[n].mark(taskInterrupting)
		}
	}
	q.Paused = true
	return nil
}
