package host

import (
	"context"
	"errors"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"
)

var errTask = errors.New("TASK_FAILED")
var errOtherOwner = errors.New("TASKS_IN_USE")

type TaskRequest struct {
	Action   string `json:"action"`
	ID       string `json:"id"`
	Title    string `json:"title"`
	Goal     string `json:"goal"`
	Provider string `json:"provider"`
	Start    int64  `json:"start"`
	Locale   string `json:"locale"`
}

type Task struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	Project string `json:"project"`
	Model   string `json:"model"`
	Status  string `json:"status"`
	Error   string `json:"error"`
	Created int64  `json:"created"`
	Start   int64  `json:"start"`
	Updated int64  `json:"updated"`
}

type TaskList struct {
	Items    []Task `json:"items"`
	Selected string `json:"selected"`
	Goal     string `json:"goal"`
	Answer   string `json:"answer"`
	Paused   bool   `json:"paused"`
	Running  bool   `json:"running"`
}

// A task operation carries a snapshot of the requesting account and project.
// The detached service owns execution and has no access to the foreground turn.
type taskService struct {
	runtime  Runtime
	dialogs  Dialogs
	owner    string
	folder   identity
	profiles modelProfiles
	store    taskStore
}

func (h *Host) taskService(rev int) (taskService, error) {
	if err := h.lockRevision(rev); err != nil {
		return taskService{}, err
	}
	defer h.mu.Unlock()
	if h.auth.offline() {
		return taskService{}, errAccount
	}
	return taskService{
		runtime: h.runtime, dialogs: h.dialogs, owner: h.auth.owner(),
		folder: h.space.folder, profiles: h.space.sources.profiles,
	}, nil
}

func (h *Host) Tasks(ctx context.Context, rev int, r TaskRequest) (TaskList, error) {
	service, err := h.taskService(rev)
	if err != nil {
		return TaskList{}, err
	}
	service.store, err = service.runtime.taskStore()
	if err != nil {
		return TaskList{}, err
	}
	next, err := service.prepare(ctx, r)
	if err != nil {
		return TaskList{}, err
	}
	if err = h.lockRevision(rev); err != nil {
		return TaskList{}, err
	}
	defer h.mu.Unlock()
	if ctx.Err() != nil || service.owner != h.auth.owner() {
		return TaskList{}, errGone
	}
	return service.execute(r, next)
}

func (s taskService) candidate(r TaskRequest) (savedTask, error) {
	if r.Action != "retry" {
		return savedTask{
			Task: Task{Title: strings.TrimSpace(r.Title)}, Goal: strings.TrimSpace(r.Goal),
			Owner: s.owner, projectRef: s.folder.reference(), Provider: r.Provider,
		}, nil
	}
	// Only the new schedule comes from the retry request. The original owner,
	// project, provider and prompt must come from the same saved task.
	q, err := s.store.snapshot()
	if err != nil {
		return savedTask{}, err
	}
	i := q.index(s.owner, r.ID)
	if i < 0 || q.Items[i].pending() {
		return savedTask{}, errGone
	}
	return q.Items[i], nil
}

func (t savedTask) validRequest(start int64) bool {
	return t.Title != "" && utf8.RuneCountInString(t.Title) <= 100 && !strings.ContainsAny(t.Title, "\r\n") &&
		t.Goal != "" && utf8.RuneCountInString(t.Goal) <= maxPrompt &&
		start >= 0 && start <= time.Now().AddDate(1, 0, 0).UnixMilli()
}

func (s taskService) resolve(task savedTask, start int64) (identity, Profile, error) {
	if !task.validRequest(start) {
		return identity{}, Profile{}, errInvalid
	}
	dir, err := task.resolveProject(s.runtime.Profile)
	if err != nil {
		return identity{}, Profile{}, err
	}
	provider, ok := s.profiles.find(task.Provider)
	if !ok {
		return identity{}, Profile{}, errConfig
	}
	return dir, provider, nil
}

func (s taskService) prepare(ctx context.Context, r TaskRequest) (savedTask, error) {
	if r.Action != "create" && r.Action != "retry" {
		return savedTask{}, nil
	}
	task, err := s.candidate(r)
	if err != nil {
		return savedTask{}, err
	}
	dir, p, err := s.resolve(task, r.Start)
	if err != nil {
		return savedTask{}, err
	}
	task.Task = Task{
		ID: randomID(), Title: task.Title, Project: filepath.Base(dir.path),
		Model: p.Name, Created: time.Now().UnixMilli(), Start: r.Start,
	}
	task.mark(taskQueued)
	if !s.dialogs.Confirm(ctx, "task", r.Locale, dir.path, p.Name+" · "+p.BaseURL) || ctx.Err() != nil {
		return savedTask{}, errAccess
	}
	if !dir.valid() {
		return savedTask{}, errProject
	}
	return task, nil
}

func (s taskService) execute(r TaskRequest, next savedTask) (TaskList, error) {
	view, wake, err := s.update(r, next)
	if err != nil {
		return TaskList{}, err
	}
	if r.Action == "delete" {
		if err = s.store.deleteAnswer(r.ID); err != nil {
			return TaskList{}, err
		}
	}
	view.Running, err = s.runtime.ensureService(s.store, wake)
	return view, err
}

// Build the view inside the transaction. Starting the service and cleaning up
// a deleted result must wait until the queue write has committed.
func (s taskService) update(r TaskRequest, next savedTask) (TaskList, bool, error) {
	var view TaskList
	var wake bool
	err := s.store.edit(func(q *queue) (bool, error) {
		recovered, err := s.store.recoverPaused(q)
		if err != nil {
			return false, err
		}
		index, err := q.apply(s.owner, r, next)
		if err != nil {
			return false, err
		}
		view, err = s.view(q, index)
		wake = q.needsWorker()
		return r.Action != "list" || recovered, err
	})
	return view, wake, err
}

func (s taskService) view(q *queue, index int) (TaskList, error) {
	view := q.list(s.owner)
	if index < 0 {
		return view, nil
	}
	selected := q.Items[index]
	view.Selected = selected.ID
	view.Goal = selected.Goal
	if selected.Status == taskDone {
		answer, err := s.store.answer(selected.ID)
		if err != nil {
			return TaskList{}, err
		}
		view.Answer = answer
	}
	return view, nil
}
