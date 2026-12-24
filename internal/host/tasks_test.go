package host

import (
	"context"
	"encoding/json"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestTaskListWireFormat(t *testing.T) {
	raw, err := json.Marshal(TaskList{Running: true, Items: []Task{}})
	var view map[string]any
	if err != nil || json.Unmarshal(raw, &view) != nil || view["running"] != true || view["paused"] != false {
		t.Fatal("WebView needs lowercase task service flags")
	}
}

func TestTaskOwnershipAndRecovery(t *testing.T) {
	h := reviewHost(t)
	d, err := h.runtime.taskStore()
	if err != nil {
		t.Fatal(err)
	}
	older, foreign, running := randomID(), randomID(), randomID()
	if err := d.edit(func(q *queue) (bool, error) {
		q.Paused = true
		q.Items = []savedTask{
			{Task: Task{ID: older, Status: "done"}, Owner: "guest", Goal: "selected"},
			{Task: Task{ID: foreign, Status: "queued"}, Owner: "another"},
			{Task: Task{ID: running, Status: "running"}, Owner: "guest"},
		}
		return true, nil
	}); err != nil {
		t.Fatal(err)
	}
	if err := atomicFile(d.path(older+".txt"), []byte("answer")); err != nil {
		t.Fatal(err)
	}
	request := func(action, id string) (TaskList, error) {
		return h.Tasks(t.Context(), h.space.version, TaskRequest{Action: action, ID: id})
	}
	for _, action := range []string{"list", "cancel", "delete", "retry"} {
		if _, err := request(action, foreign); err != errTask && err != errGone {
			t.Fatalf("%s accepted a task from another account", action)
		}
	}
	if _, err := request("pause", ""); err != errOtherOwner {
		t.Fatal("allowed pausing another account's pending work")
	}
	view, err := request("list", older)
	if err != nil || !view.Paused || view.Running || len(view.Items) != 2 {
		t.Fatal("unexpected paused queue")
	}
	if view.Items[0].ID != running || view.Items[0].Status != "interrupted" || view.Items[1].ID != older {
		t.Fatal("lost recovery or newest-first order")
	}
	if view.Selected != older || view.Goal != "selected" || view.Answer != "answer" {
		t.Fatal("selected task details missing")
	}
}

func TestTaskLimitsAndRetry(t *testing.T) {
	original := savedTask{Task: Task{ID: randomID(), Status: "done"}, Owner: "guest"}
	next := savedTask{Task: Task{ID: randomID(), Status: "queued"}, Owner: "guest"}
	q := queue{Items: []savedTask{original}}
	retry := TaskRequest{Action: "retry", ID: original.ID}
	if i, err := q.apply("guest", retry, next); err != nil || i != 1 || !slices.Equal(q.Items, []savedTask{original, next}) {
		t.Fatal("retry must append a distinct task without replacing its source")
	}
	for _, action := range []string{"retry", "delete"} {
		if _, err := q.apply("guest", TaskRequest{Action: action, ID: next.ID}, next); err != errTask {
			t.Fatalf("%s accepted a pending task", action)
		}
	}
	for _, tc := range []struct{ own, total int }{{79, 80}, {2, 255}} {
		q.Items = make([]savedTask, tc.total)
		for i := range q.Items {
			q.Items[i].Owner = "other"
			if i < tc.own {
				q.Items[i].Owner = "guest"
			}
		}
		create := TaskRequest{Action: "create"}
		if i, err := q.apply("guest", create, next); err != nil || i != tc.total {
			t.Fatal("refused the last free slot")
		}
		if _, err := q.apply("guest", create, next); err != errLimit || len(q.Items) != tc.total+1 {
			t.Fatal("queue grew past its limit")
		}
	}
}

func TestTaskApprovalUsesStoredRetryAndNewSchedule(t *testing.T) {
	h := reviewHost(t)
	h.space.sources.profiles = []Profile{{ID: "chosen", Name: "Local", BaseURL: "http://localhost"}}
	original := savedTask{
		Task:  Task{ID: randomID(), Status: "failed", Title: "Review", Error: "TIMEOUT"},
		Owner: "guest", projectRef: h.space.folder.reference(), Provider: "chosen", Goal: "read",
	}
	store, err := h.runtime.taskStore()
	if err != nil {
		t.Fatal(err)
	}
	if err := store.edit(func(q *queue) (bool, error) {
		q.Paused = true
		q.Items = []savedTask{original}
		return true, nil
	}); err != nil {
		t.Fatal(err)
	}
	asked := 0
	h.dialogs.Confirm = func(_ context.Context, kind, _, path, detail string) bool {
		asked++
		return kind == "task" && path == original.Root && detail == "Local · http://localhost"
	}
	send := func(req TaskRequest) (TaskList, error) {
		return h.Tasks(t.Context(), h.space.version, req)
	}
	for _, title := range []string{"  ", "two\nlines", strings.Repeat("中", 101)} {
		if _, err := send(TaskRequest{Action: "create", Title: title, Goal: "read", Provider: "chosen"}); err != errInvalid {
			t.Fatal("invalid title accepted")
		}
	}
	for _, start := range []int64{-1, time.Now().AddDate(1, 0, 1).UnixMilli()} {
		if _, err := send(TaskRequest{Action: "retry", ID: original.ID, Start: start}); err != errInvalid {
			t.Fatal("invalid schedule accepted")
		}
	}
	start := time.Now().Add(time.Hour).UnixMilli()
	view, err := send(TaskRequest{Action: "retry", ID: original.ID, Start: start, Title: "other", Goal: "other", Provider: "other"})
	if err != nil || asked != 1 || len(view.Items) != 2 || view.Goal != original.Goal || view.Selected == original.ID {
		t.Fatal("retry did not require one fresh approval for the saved request")
	}
	retry := view.Items[0]
	if retry.Title != original.Title || retry.Start != start || retry.Error != "" || retry.Status != "queued" || retry.Model != "Local" {
		t.Fatal("retry retained the old outcome or accepted a changed request")
	}
}
