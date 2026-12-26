package main

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/spf13/cobra"
	"kipivo-mygo/internal/host"
)

func (c *client) request(ctx context.Context, r host.TaskRequest) (host.TaskList, error) {
	if err := c.open(ctx); err != nil {
		return host.TaskList{}, err
	}
	r.Locale = c.locale
	return c.host.Tasks(ctx, c.state.Revision, r)
}
func (c *client) list(ctx context.Context) (host.TaskList, error) {
	return c.request(ctx, host.TaskRequest{Action: "list"})
}
func (c *client) lines(data any, lines []string) error {
	if len(lines) == 0 {
		return c.output(data, c.tr("No entries.", "暂无记录。"))
	}
	return c.output(data, strings.Join(lines, "\n"))
}
func stamp(ms int64) string {
	if ms == 0 {
		return "—"
	}
	return time.UnixMilli(ms).Format("2006-01-02 15:04 MST")
}
func (c *client) status(v string) string {
	if c.locale != "zh-CN" {
		return v
	}
	names := map[string]string{"queued": "等待中", "running": "运行中", "review": "待审阅", "done": "已完成", "failed": "失败", "canceled": "已取消", "interrupted": "已中断", "canceling": "取消中", "provisioning": "准备中", "interrupting": "正在停止"}
	if label := names[v]; label != "" {
		return label
	}
	return v
}
func (c *client) taskLine(t host.Task) string {
	marker := " "
	if t.Unread {
		marker = "●"
	}
	state := c.status(t.Status)
	if t.Error != "" {
		state += " (" + t.Error + ")"
	}
	when := stamp(t.Updated)
	if t.Status == "queued" && t.Start > 0 {
		when = stamp(t.Start)
		if zone, err := host.TaskLocation(t.Zone); err == nil && t.Zone != "" {
			when = time.UnixMilli(t.Start).In(zone).Format("2006-01-02 15:04 -07:00")
		}
	}
	return fmt.Sprintf("%s %s  %s  %s  %s  %s", marker, t.ID, state, when, t.Project, t.Title)
}
func (c *client) item(v host.TaskList) error {
	for _, t := range v.Items {
		if t.ID != v.Selected {
			continue
		}
		text := c.taskLine(t)
		if t.Worktree != nil {
			text += "\n" + t.Worktree.Branch + " · " + t.Worktree.Base
		}
		if v.AnswerUnavailable {
			text += "\n" + c.tr("Result is unavailable.", "结果已不可用。")
		}
		if v.Answer != "" {
			text += "\n\n" + v.Answer
		}
		return c.output(struct {
			host.Task
			Answer      string `json:"answer,omitempty"`
			Unavailable bool   `json:"answerUnavailable,omitempty"`
		}{t, v.Answer, v.AnswerUnavailable}, text)
	}
	return notFound
}

func (c *client) tasks() *cobra.Command {
	list := func(ctx context.Context, args []string) error {
		if len(args) != 0 {
			return invalid
		}
		v, err := c.list(ctx)
		if err != nil {
			return err
		}
		var rows []string
		for _, t := range v.Items {
			rows = append(rows, c.taskLine(t))
		}
		return c.lines(v.Items, rows)
	}
	cmd := command("tasks", c.tr("Background runs and results", "后台任务与结果"), list)
	cmd.AddCommand(command("list", cmd.Short, list), c.newTask(false))
	cmd.AddCommand(command("release ID", c.tr("Unlink a working copy already removed with Git", "解除已被 Git 移除的副本关联"), func(ctx context.Context, args []string) error {
		if len(args) != 1 {
			return invalid
		}
		if !c.interactive || c.json {
			return denied
		}
		// A headless host has no OS Trash. Only the missing-copy confirmation
		// is accepted by this client, never a request to delete a live tree.
		_, err := c.request(ctx, host.TaskRequest{Action: "remove-worktree", ID: args[0]})
		if err != nil {
			return err
		}
		return c.output(nil, c.tr("Unlinked", "已解除关联")+" · "+args[0])
	}))
	for _, op := range []struct{ name, en, zh string }{
		{"show", "Read a result", "查看结果"}, {"wait", "Wait for completion", "等待运行结束"}, {"cancel", "Cancel a pending run", "取消运行"}, {"retry", "Approve a new run", "再次运行"}, {"remove", "Delete a finished run", "删除记录"},
	} {
		var byID string
		sub := command(op.name+" [ID]", c.tr(op.en, op.zh), func(ctx context.Context, args []string) error {
			id := byID
			if len(args) == 1 && id == "" {
				id = args[0]
			} else if len(args) > 0 || id == "" {
				return invalid
			}
			action := op.name
			switch action {
			case "show":
				action = "list"
			case "wait":
				return c.wait(ctx, id)
			case "remove":
				if !c.approve(ctx, c.tr("Delete result?", "删除此结果？")+"\n"+id) {
					return denied
				}
				action = "delete"
			}
			req := host.TaskRequest{Action: action, ID: id}
			if action == "retry" && c.model != "" {
				if err := c.open(ctx); err != nil {
					return err
				}
				var err error
				req.Provider, err = c.profileID(c.model)
				if err != nil {
					return err
				}
			}
			v, err := c.request(ctx, req)
			if err != nil {
				return err
			}
			if action == "delete" {
				return c.output(map[string]string{"removed": id}, c.tr("Removed", "已删除")+" · "+id)
			}
			return c.item(v)
		})
		sub.Flags().StringVar(&byID, "id", "", "task ID")
		cmd.AddCommand(sub)
	}
	return cmd
}

func (c *client) wait(ctx context.Context, id string) error {
	ticker := time.NewTicker(500 * time.Millisecond)
	defer ticker.Stop()
	for {
		v, err := c.request(ctx, host.TaskRequest{Action: "list", ID: id})
		if err != nil {
			return err
		}
		found := false
		for _, t := range v.Items {
			if t.ID != id {
				continue
			}
			found = true
			if t.Finished != 0 || t.Status == "done" || t.Status == "review" || t.Status == "failed" || t.Status == "canceled" || t.Status == "interrupted" {
				if err := c.item(v); err != nil {
					return err
				}
				if t.Status != "done" && t.Status != "review" || v.AnswerUnavailable {
					return errRun
				}
				return nil
			}
		}
		if !found {
			return notFound
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-ticker.C:
		}
	}
}

func (c *client) notifications() *cobra.Command {
	list := func(ctx context.Context, args []string) error {
		if len(args) > 0 {
			return invalid
		}
		v, err := c.list(ctx)
		if err != nil {
			return err
		}
		items := []host.Task{}
		var rows []string
		for _, t := range v.Items {
			if t.Finished != 0 {
				items = append(items, t)
				rows = append(rows, c.taskLine(t))
			}
		}
		return c.lines(items, rows)
	}
	cmd := command("notifications", c.tr("Read completed task notifications", "通知中心"), list)
	cmd.AddCommand(command("list", cmd.Short, list), command("read ID", c.tr("Open result and mark it read", "查看并标为已读"), func(ctx context.Context, args []string) error {
		if len(args) != 1 {
			return invalid
		}
		v, err := c.request(ctx, host.TaskRequest{Action: "read", ID: args[0]})
		if err != nil {
			return err
		}
		return c.item(v)
	}), command("read-all", c.tr("Mark current results read", "全部标为已读"), func(ctx context.Context, args []string) error {
		if len(args) != 0 {
			return invalid
		}
		v, err := c.list(ctx)
		if err != nil {
			return err
		}
		var through int64
		for _, t := range v.Items {
			through = max(through, t.Finished)
		}
		_, err = c.request(ctx, host.TaskRequest{Action: "read-all", ReadThrough: through})
		if err != nil {
			return err
		}
		return c.output(map[string]int64{"through": through}, c.tr("Marked as read.", "已标为已读。"))
	}))
	return cmd
}

func (c *client) service() *cobra.Command {
	return command("service [status|start|stop]", c.tr("Inspect, resume or pause the queue", "查看、恢复或暂停后台队列"), func(ctx context.Context, args []string) error {
		action := "list"
		if len(args) > 1 {
			return invalid
		}
		if len(args) == 1 {
			switch args[0] {
			case "status":
			case "start":
				action = "start"
			case "stop":
				action = "pause"
			default:
				return invalid
			}
		}
		v, err := c.request(ctx, host.TaskRequest{Action: action})
		if err != nil {
			return err
		}
		label := c.tr("Idle", "空闲")
		if v.Paused {
			label = c.tr("Paused", "已暂停")
		} else if v.Running {
			label = c.tr("Running", "运行中")
		}
		return c.output(map[string]bool{"running": v.Running, "paused": v.Paused}, label)
	})
}

func (c *client) changes() *cobra.Command {
	var task string
	cmd := command("changes [path]", c.tr("Inspect local changes or a task working copy", "查看工作区或任务副本差异"), func(ctx context.Context, args []string) error {
		if len(args) > 1 {
			return invalid
		}
		if err := c.open(ctx); err != nil {
			return err
		}
		var page host.Changes
		var err error
		if task == "" {
			if err = c.project(ctx); err != nil {
				return err
			}
			page, err = c.host.Changes(ctx, c.state.Revision)
		} else {
			page, err = c.host.TaskChanges(ctx, c.state.Revision, task)
		}
		if err != nil {
			return err
		}
		if len(args) == 1 {
			var v host.Comparison
			if task == "" {
				v, err = c.host.Inspect(ctx, c.state.Revision, args[0])
			} else {
				v, err = c.host.TaskInspect(ctx, c.state.Revision, task, args[0])
			}
			if err != nil {
				return err
			}
			return c.output(map[string]string{"path": v.Path, "diff": v.Diff}, v.Diff)
		}
		var rows []string
		for _, f := range page.Files {
			rows = append(rows, f.Index+f.Work+"  "+f.Path)
		}
		if page.More {
			rows = append(rows, "…")
		}
		return c.lines(page, rows)
	})
	cmd.Flags().StringVar(&task, "task", "", "task ID")
	return cmd
}
