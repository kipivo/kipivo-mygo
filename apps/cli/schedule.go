package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/spf13/cobra"
	"kipivo-mygo/internal/agent"
	"kipivo-mygo/internal/host"
)

type planOptions struct {
	title, at, zone, repeat, clock, days, template, arguments string
	interval, monthDay                                        int
	skip, worktree, preview                                   bool
}

func localZone() string {
	if z := strings.TrimPrefix(os.Getenv("TZ"), ":"); z != "" && z != "Local" {
		if _, err := time.LoadLocation(z); err == nil {
			return z
		}
	}
	if local, err := filepath.EvalSymlinks("/etc/localtime"); err == nil {
		if _, name, ok := strings.Cut(filepath.ToSlash(local), "/zoneinfo/"); ok {
			return name
		}
	}
	if name := time.Local.String(); name != "Local" {
		if _, err := time.LoadLocation(name); err == nil {
			return name
		}
	}
	// An unknown Windows or container time zone must not silently move a plan.
	return ""
}

func (c *client) schedule() *cobra.Command { return c.newTask(true) }
func (c *client) newTask(schedule bool) *cobra.Command {
	var o planOptions
	use, short := "add [instruction]", c.tr("Approve a one-time task", "新建一次性任务")
	if schedule {
		use, short = "schedule [instruction]", c.tr("Preview or approve a local schedule", "预览或确认定时计划")
	}
	cmd := command(use, short, func(ctx context.Context, args []string) error {
		if o.zone == "" && o.at == "" && schedule {
			o.zone = localZone()
		}
		text := strings.TrimSpace(strings.Join(args, " "))
		if o.template != "" {
			if text != "" {
				return invalid
			}
			t, goal, err := c.templateContent(ctx, o.template)
			if err != nil {
				return err
			}
			if o.title == "" {
				o.title = t.Title
			}
			text = goal
		}
		if strings.Contains(text, "$ARGUMENTS") {
			if strings.TrimSpace(o.arguments) == "" {
				return invalid
			}
			text = strings.ReplaceAll(text, "$ARGUMENTS", strings.TrimSpace(o.arguments))
		} else if o.arguments != "" {
			return invalid
		}
		if text == "" || len([]rune(text)) > 16000 {
			return invalid
		}
		d := agent.TaskDraft{Goal: text, Kind: "once"}
		if schedule {
			if o.repeat == "" && o.at == "" {
				d = host.ParseTaskText(text)
				if d.Kind == "" {
					return errTime
				}
			} else if o.repeat != "" {
				if o.at != "" {
					return invalid
				}
				d.Kind, d.At, d.Interval, d.MonthDay = o.repeat, o.clock, o.interval, o.monthDay
				if o.days != "" {
					for _, s := range strings.Split(o.days, ",") {
						n, err := strconv.Atoi(strings.TrimSpace(s))
						if err != nil {
							return invalid
						}
						d.Weekdays = append(d.Weekdays, n)
					}
				}
			}
			if o.repeat == "" && (o.clock != "" || o.interval != 0 || o.monthDay != 0 || o.days != "") {
				return invalid
			}
		}
		return c.plan(ctx, d, o)
	})
	f := cmd.Flags()
	f.StringVar(&o.title, "title", "", "task title")
	f.StringVar(&o.at, "at", "", "one-time RFC3339 timestamp with offset")
	f.BoolVar(&o.preview, "dry-run", false, c.tr("preview only, no provider request", "仅预览，不调用模型"))
	f.StringVar(&o.template, "template", "", "saved template ID")
	f.StringVar(&o.arguments, "args", "", "literal template arguments")
	if schedule {
		f.StringVar(&o.repeat, "repeat", "", "daily | weekdays | weekly | monthly | interval")
		f.StringVar(&o.zone, "zone", "", "IANA time zone (defaults to the --at offset or local zone)")
		f.StringVar(&o.clock, "time", "", "HH:mm")
		f.StringVar(&o.days, "days", "", "weekly days, e.g. 1,3,5 (Sunday = 0)")
		f.IntVar(&o.monthDay, "day", 0, "monthly day 1–31")
		f.IntVar(&o.interval, "minutes", 0, "interval 5–10080")
		f.BoolVar(&o.skip, "skip-missed", false, "skip missed runs instead of catching up once")
		cmd.Example = "  kipivo schedule --dry-run \"每个工作日上午 9 点总结进度\"\n  kipivo schedule --repeat weekly --days 1,5 --time 09:00 --zone Asia/Shanghai \"Summarize notes\""
	} else {
		f.BoolVar(&o.worktree, "worktree", false, c.tr("request a separate writable Git working copy", "申请可编辑的独立 Git 副本"))
	}
	return cmd
}

func (d planOptions) request(draft agent.TaskDraft, now time.Time) (host.TaskRequest, error) {
	goal := strings.TrimSpace(draft.Goal)
	title := strings.TrimSpace(d.title)
	if title == "" {
		title = draft.Title
	}
	if title == "" {
		line, _, _ := strings.Cut(goal, "\n")
		runes := []rune(strings.TrimSpace(line))
		title = string(runes[:min(len(runes), 40)])
	}
	if goal == "" || title == "" || len([]rune(title)) > 100 || strings.ContainsAny(title, "\x00\r\n") || strings.ContainsRune(goal, 0) {
		return host.TaskRequest{}, invalid
	}
	r := host.TaskRequest{Action: "create", Goal: goal, Title: title, Worktree: d.worktree}
	if draft.Kind == "once" {
		if d.skip || d.repeat != "" {
			return r, invalid
		}
		if d.at == "" && draft.Date == "" {
			return r, nil
		}
		var when time.Time
		var err error
		r.Zone = d.zone
		if d.at != "" {
			when, err = time.Parse(time.RFC3339, d.at)
			if err != nil {
				return r, errTime
			}
			// time.Parse normalizes invalid offsets such as +00:60.
			if !strings.HasSuffix(d.at, "Z") {
				offset := d.at[len(d.at)-len("-07:00"):]
				if _, e := host.TaskLocation(offset); e != nil && offset != "-00:00" {
					return r, errTime
				}
			}
			if r.Zone == "" {
				r.Zone = when.Format("-07:00")
			}
			if _, e := host.TaskLocation(r.Zone); e != nil {
				return r, errTime
			}
		} else {
			if d.zone == "" {
				return r, errTime
			}
			loc, e := host.TaskLocation(d.zone)
			if e != nil {
				return r, errTime
			}
			date := draft.Date
			switch date {
			case "today":
				date = now.In(loc).Format(time.DateOnly)
			case "tomorrow":
				date = now.In(loc).AddDate(0, 0, 1).Format(time.DateOnly)
			}
			value := date + "T" + draft.At
			const format = "2006-01-02T15:04"
			when, err = time.ParseInLocation(format, value, loc)
			if err != nil || when.Format(format) != value {
				return r, errTime
			}
		}
		if err != nil || !when.After(now) || when.After(now.AddDate(1, 0, 0)) {
			return r, errTime
		}
		r.Start = when.UnixMilli()
		return r, nil
	}
	if d.zone == "" || d.worktree || d.at != "" {
		return r, errTime
	}
	rule := &host.Schedule{Zone: d.zone, Kind: draft.Kind, SkipMissed: d.skip, Interval: draft.Interval, MonthDay: draft.MonthDay, Weekdays: draft.Weekdays}
	if draft.Kind != "interval" {
		clock, err := time.Parse("15:04", draft.At)
		if err != nil || len(draft.At) != 5 {
			return r, errTime
		}
		rule.Minute = clock.Hour()*60 + clock.Minute()
	} else if draft.At != "" {
		return r, errTime
	}
	r.Schedule = rule
	r.Action = "routine-save"
	return r, nil
}

func (c *client) plan(ctx context.Context, draft agent.TaskDraft, opts planOptions) error {
	now := time.Now()
	req, err := opts.request(draft, now)
	if err != nil {
		return err
	}
	if err = c.project(ctx); err != nil {
		return err
	}
	var dates []string
	if req.Schedule != nil {
		next, e := c.host.PreviewSchedule(c.state.Revision, *req.Schedule)
		if e != nil {
			return errTime
		}
		zone, _ := time.LoadLocation(req.Schedule.Zone)
		for _, v := range next {
			dates = append(dates, time.UnixMilli(v).In(zone).Format(time.RFC3339))
		}
	} else if opts.preview {
		at := now
		if req.Start != 0 {
			zone, e := host.TaskLocation(req.Zone)
			if e != nil {
				return errTime
			}
			at = time.UnixMilli(req.Start).In(zone)
			dates = append(dates, at.Format(time.RFC3339))
		}
		req.Goal = host.ExpandTaskGoal(req.Goal, c.state.Project, at)
	}
	upcoming := strings.Join(dates, "\n")
	if opts.preview {
		label := c.tr("Preview only", "仅预览") + " · " + c.state.Project + " · " + req.Title + "\n" + req.Goal
		if req.Worktree {
			label += "\n" + c.tr("Separate Git working copy", "独立 Git 副本")
		}
		if req.Schedule != nil {
			label += "\n" + req.Schedule.Zone
		} else if req.Zone != "" {
			label += "\n" + req.Zone
		}
		if upcoming != "" {
			label += "\n" + upcoming
		}
		return c.output(map[string]any{"preview": true, "project": c.state.Project, "title": req.Title, "goal": req.Goal, "schedule": req.Schedule, "zone": req.Zone, "next": dates, "worktree": req.Worktree}, label)
	}
	req.Provider, err = c.profileID(c.model)
	if err != nil {
		return err
	}
	c.upcoming = upcoming
	defer func() { c.upcoming = "" }()
	v, err := c.request(ctx, req)
	if err != nil {
		return err
	}
	if req.Schedule == nil {
		return c.item(v)
	}
	if len(v.Routines) == 0 {
		return notFound
	}
	return c.routineLine(v.Routines[len(v.Routines)-1])
}

func (c *client) routineLabel(r host.Routine) string {
	next := c.tr("Paused", "已暂停")
	if !r.Paused {
		zone, err := time.LoadLocation(r.Schedule.Zone)
		if err != nil {
			zone = time.UTC
		}
		next = time.UnixMilli(r.Next).In(zone).Format(time.RFC3339)
	}
	if r.Error != "" {
		next += " · " + r.Error
	}
	return fmt.Sprintf("%s  %s  %s  %s  %s  %s", r.ID, r.Title, r.Project, r.Model, r.Schedule.Zone, next)
}
func (c *client) routineLine(r host.Routine) error { return c.output(r, c.routineLabel(r)) }

func (c *client) routines() *cobra.Command {
	return command("routines [list|show|pause|resume|run|history|remove] [ID]", c.tr("Recurring tasks and run history", "管理周期任务与历史"), func(ctx context.Context, args []string) error {
		v, err := c.list(ctx)
		if err != nil {
			return err
		}
		if len(args) == 0 || len(args) == 1 && args[0] == "list" {
			var rows []string
			for _, r := range v.Routines {
				rows = append(rows, c.routineLabel(r))
			}
			return c.lines(v.Routines, rows)
		}
		if len(args) != 2 {
			return invalid
		}
		act, id := args[0], args[1]
		if act == "history" {
			runs := []host.Task{}
			var lines []string
			for _, t := range v.Items {
				if t.RoutineID == id {
					runs = append(runs, t)
					lines = append(lines, c.taskLine(t))
				}
			}
			return c.lines(runs, lines)
		}
		for _, r := range v.Routines {
			if r.ID != id {
				continue
			}
			switch act {
			case "show":
				act = "open"
			case "pause", "resume", "run":
			case "remove":
				if !c.approve(ctx, c.tr("Delete schedule? Saved results remain.", "删除计划？已有结果会保留。")+"\n"+r.Title) {
					return denied
				}
				act = "delete"
			default:
				return invalid
			}
			updated, err := c.request(ctx, host.TaskRequest{Action: "routine-" + act, ID: id, Version: r.Version})
			if err != nil {
				return err
			}
			if act == "run" {
				return c.item(updated)
			}
			if act == "open" {
				return c.output(map[string]any{"routine": r, "goal": updated.Goal}, c.routineLabel(r)+"\n"+updated.Goal)
			}
			if act == "delete" {
				return c.output(map[string]string{"removed": id}, c.tr("Removed", "已删除")+" · "+id)
			}
			for _, next := range updated.Routines {
				if next.ID == id {
					return c.routineLine(next)
				}
			}
		}
		return notFound
	})
}

func (c *client) templateContent(ctx context.Context, id string) (host.TaskTemplate, string, error) {
	v, err := c.list(ctx)
	if err != nil {
		return host.TaskTemplate{}, "", err
	}
	for _, t := range v.Templates {
		if t.ID == id {
			info, e := c.request(ctx, host.TaskRequest{Action: "template-open", ID: t.ID, Version: t.Version})
			return t, info.Goal, e
		}
	}
	return host.TaskTemplate{}, "", notFound
}
func (c *client) templates() *cobra.Command {
	var title string
	cmd := command("templates [list|show|add|edit|remove] [ID] [instruction]", c.tr("Manage reusable instructions", "管理任务模板"), func(ctx context.Context, args []string) error {
		if len(args) == 0 || len(args) == 1 && args[0] == "list" {
			v, err := c.list(ctx)
			if err != nil {
				return err
			}
			var rows []string
			for _, t := range v.Templates {
				rows = append(rows, t.ID+"  "+t.Title)
			}
			return c.lines(v.Templates, rows)
		}
		if len(args) < 2 {
			return invalid
		}
		req := host.TaskRequest{Action: "template-save", Title: title}
		switch args[0] {
		case "add":
			req.Goal = strings.Join(args[1:], " ")
		case "show", "edit", "remove":
			t, goal, err := c.templateContent(ctx, args[1])
			if err != nil {
				return err
			}
			req.ID, req.Version = t.ID, t.Version
			if args[0] == "edit" {
				if title == "" {
					req.Title = t.Title
				}
				req.Goal = strings.Join(args[2:], " ")
			} else if len(args) != 2 {
				return invalid
			} else if args[0] == "show" {
				return c.output(map[string]string{"title": t.Title, "goal": goal}, t.Title+"\n"+goal)
			} else {
				if !c.approve(ctx, c.tr("Delete template?", "删除模板？")+"\n"+t.Title) {
					return denied
				}
				req.Action = "template-delete"
			}
		default:
			return invalid
		}
		v, err := c.request(ctx, req)
		if err != nil {
			return err
		}
		if req.Action == "template-delete" {
			return c.output(map[string]string{"removed": req.ID}, c.tr("Removed", "已删除")+" · "+req.ID)
		}
		for i := len(v.Templates) - 1; i >= 0; i-- {
			t := v.Templates[i]
			if req.ID == "" || t.ID == req.ID {
				return c.output(t, t.ID+" · "+t.Title)
			}
		}
		return notFound
	})
	cmd.Flags().StringVar(&title, "title", "", "template title")
	return cmd
}
