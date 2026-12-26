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
	Action      string    `json:"action"`
	ID          string    `json:"id"`
	Title       string    `json:"title"`
	Goal        string    `json:"goal"`
	Provider    string    `json:"provider"`
	Start       int64     `json:"start"`
	Zone        string    `json:"zone,omitempty"`
	ReadThrough int64     `json:"readThrough,omitempty"`
	Worktree    bool      `json:"worktree"`
	Locale      string    `json:"locale"`
	Schedule    *Schedule `json:"schedule,omitempty"`
	Version     string    `json:"version,omitempty"`
}

type Task struct {
	ID        string        `json:"id"`
	Title     string        `json:"title"`
	Project   string        `json:"project"`
	Model     string        `json:"model"`
	Status    string        `json:"status"`
	Error     string        `json:"error"`
	Created   int64         `json:"created"`
	Start     int64         `json:"start"`
	Updated   int64         `json:"updated"`
	Worktree  *TaskWorktree `json:"worktree,omitempty"`
	RoutineID string        `json:"routineId,omitempty"`
	Zone      string        `json:"zone,omitempty"`
	Finished  int64         `json:"finished,omitempty"`
	Unread    bool          `json:"unread,omitempty"`
}

type TaskList struct {
	Items             []Task         `json:"items"`
	Selected          string         `json:"selected"`
	Goal              string         `json:"goal"`
	Answer            string         `json:"answer"`
	AnswerUnavailable bool           `json:"answerUnavailable,omitempty"`
	NeedsProvider     bool           `json:"needsProvider,omitempty"`
	Paused            bool           `json:"paused"`
	Running           bool           `json:"running"`
	Routines          []Routine      `json:"routines"`
	Templates         []TaskTemplate `json:"templates"`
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
	if h.auth.offline() {
		h.mu.Unlock()
		return taskService{}, errAccount
	}
	s := taskService{
		runtime: h.runtime, dialogs: h.dialogs, owner: h.auth.owner(),
		folder: h.space.folder, profiles: h.space.sources.profiles,
	}
	h.mu.Unlock()
	store, err := s.runtime.taskStore()
	s.store = store
	return s, err
}

func (h *Host) Tasks(ctx context.Context, rev int, r TaskRequest) (TaskList, error) {
	service, err := h.taskService(rev)
	if err != nil {
		return TaskList{}, err
	}
	if r.Action == "remove-worktree" {
		if err = h.removeTaskWorktree(ctx, rev, service, r); err != nil {
			return TaskList{}, err
		}
		r.Action = "list"
	}
	next, err := service.prepare(ctx, r)
	if err != nil {
		return TaskList{}, err
	}
	if err = h.lockRevision(rev); err != nil {
		return TaskList{}, err
	}
	defer h.mu.Unlock()
	if ctx.Err() != nil || h.auth.offline() || service.owner != h.auth.owner() {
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
	// Keep the original owner, project, prompt and valid profile. Replacing
	// a retired profile requires an explicit choice and a new native prompt.
	q, err := s.store.snapshot()
	if err != nil {
		return savedTask{}, err
	}
	i := q.index(s.owner, r.ID)
	if i < 0 || q.Items[i].pending() {
		return savedTask{}, errGone
	}
	task := q.Items[i]
	if _, ok := s.profiles.find(task.Provider); !ok {
		if _, ok := s.profiles.find(r.Provider); !ok {
			return savedTask{}, errConfig
		}
		task.Provider = r.Provider
	}
	return task, nil
}

func (t savedTask) validRequest(start int64) bool {
	return t.Title != "" && utf8.RuneCountInString(t.Title) <= 100 && !strings.ContainsAny(t.Title, "\r\n\x00") &&
		t.Goal != "" && utf8.RuneCountInString(t.Goal) <= maxPrompt && !strings.ContainsRune(t.Goal, 0) &&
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
	if r.Zone != "" && ((r.Action != "create" && r.Action != "retry") || r.Start <= 0) {
		return savedTask{}, errInvalid
	}
	if r.Schedule != nil && r.Action != "routine-save" {
		return savedTask{}, errInvalid
	}
	switch r.Action {
	case "routine-save", "routine-resume", "routine-run":
		return s.prepareRoutine(ctx, r)
	}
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
	needsWorktree := (r.Action == "create" && r.Worktree) || (r.Action == "retry" && task.Worktree != nil)
	task.Checkout = projectRef{}
	task.Outputs = nil
	zone, err := TaskLocation(r.Zone)
	if err != nil {
		return savedTask{}, errInvalid
	}
	task.Task = Task{
		ID: randomID(), Title: task.Title, Project: filepath.Base(dir.path),
		Model: p.Name, Created: time.Now().UnixMilli(), Start: r.Start, Zone: r.Zone,
	}
	task.mark(taskQueued)
	if r.Action == "create" {
		if err := task.expandGoal(zone); err != nil {
			return savedTask{}, err
		}
	}
	detail := p.Name + " · " + p.BaseURL
	kind := "task"
	if needsWorktree {
		task.Worktree, err = s.runtime.planWorktree(ctx, dir, task.ID)
		if err != nil {
			return savedTask{}, err
		}
		kind = "task-worktree"
		detail += "\n" + task.Worktree.Branch + " · " + task.Worktree.Base[:12] + "\n" + worktreePath(dir.path, task.ID)
	}
	if r.Action == "retry" {
		label := "Retry task"
		if r.Locale == "zh-CN" {
			label = "重试任务"
		}
		detail += "\n" + label + " · " + r.ID
	}
	if task.Start > 0 {
		detail += "\n" + time.UnixMilli(task.Start).In(zone).Format("2006-01-02 15:04:05 -07:00")
		if task.Zone != "" {
			detail += " · " + task.Zone
		}
	}
	detail += "\n" + task.Title + "\n" + task.Goal
	if !s.dialogs.Confirm(ctx, kind, r.Locale, dir.path, detail) || ctx.Err() != nil {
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

// Only explicit execution actions can start a detached worker. In particular,
// inspecting a dormant queue or expanding a template must never bill a model.
func (r TaskRequest) startsWorker() bool {
	switch r.Action {
	case "create", "retry", "start", "routine-save", "routine-run", "routine-resume":
		return true
	}
	return false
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
		if strings.HasPrefix(r.Action, "routine-") || strings.HasPrefix(r.Action, "template-") {
			index, text, changed, e := q.applyLibrary(s.owner, r, next, time.Now().UnixMilli())
			if e != nil {
				return false, e
			}
			view, err = s.view(q, index)
			if text != "" {
				view.Goal = text
			}
			wake = r.startsWorker() && q.needsWorker()
			return recovered || changed, err
		}
		index, err := q.apply(s.owner, r, next)
		if err != nil {
			return false, err
		}
		view, err = s.view(q, index)
		wake = r.startsWorker() && q.needsWorker()
		return recovered || r.Action != "list", err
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
	_, available := s.profiles.find(selected.Provider)
	view.NeedsProvider = !selected.pending() && !available
	if selected.hasAnswer() {
		answer, err := s.store.answer(selected.ID)
		view.AnswerUnavailable = err != nil
		view.Answer = answer
	}
	return view, nil
}
