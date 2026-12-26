package main

import (
	"context"
	"strings"
	"unicode"

	"kipivo-mygo/internal/host"
)

// Slash commands are data, never shell expressions. Preserve Windows paths,
// quoted spaces, empty arguments and literal dollar signs.
func splitCommand(line string) ([]string, error) {
	var args []string
	var b strings.Builder
	var quote rune
	started := false
	for _, r := range line {
		switch {
		case quote != 0 && r == quote:
			quote = 0
		case quote == 0 && (!started || strings.HasSuffix(b.String(), "=")) && (r == '"' || r == '\''):
			quote = r
			started = true
		case quote == 0 && unicode.IsSpace(r):
			if started {
				args = append(args, b.String())
				b.Reset()
				started = false
			}
		default:
			b.WriteRune(r)
			started = true
		}
	}
	if quote != 0 {
		return nil, invalid
	}
	if started {
		args = append(args, b.String())
	}
	if len(args) == 0 {
		return nil, invalid
	}
	return args, nil
}

type entry struct{ value, help string }

func (c *client) menu() []entry {
	return []entry{
		{"model", c.tr("Choose a saved model", "选择已保存的模型")},
		{"connect", c.tr("Add a model connection", "添加模型")},
		{"project", c.tr("Open a folder by path", "按路径打开文件夹")},
		{"mode", c.tr("Choose ask, review or auto", "选择只读、先审阅或自动修改")},
		{"review", c.tr("Preview and approve edits [number]", "预览并批准修改 [序号]")},
		{"reject", c.tr("Decline pending edits [number]", "拒绝待审阅修改 [序号]")},
		{"undo", c.tr("Undo the latest automatic edits", "撤销上一次自动修改")},
		{"changes", c.tr("Show Git status or a file diff", "列出变更或查看文件差异")},
		{"tasks", c.tr("List, add or inspect background tasks", "查看或创建后台任务")},
		{"schedule", c.tr("Plan a task using natural language", "用自然语言安排任务")},
		{"draft", c.tr("Check the latest proposed task", "查看助手建议的计划")},
		{"routines", c.tr("Review, pause and resume routines", "管理周期计划")},
		{"notifications", c.tr("Check completed tasks", "查看完成通知")},
		{"templates", c.tr("Manage reusable instructions", "管理任务模板")},
		{"service", c.tr("Check the task worker", "查看任务服务")},
		{"models", c.tr("List or remove saved models", "管理已保存的模型")},
		{"new", c.tr("Start a new chat", "开始新对话")},
		{"help", c.tr("Show shortcuts and commands", "查看快捷键与命令")},
		{"exit", c.tr("Exit Kipivo", "退出 Kipivo")},
	}
}

func (c *client) helpText() string {
	lines := []string{c.tr("Enter send · Alt+Enter newline · Tab complete · Ctrl+C stop / quit", "Enter 发送 · Alt+Enter 换行 · Tab 补全 · Ctrl+C 停止或退出")}
	for _, item := range c.menu() {
		lines = append(lines, "/"+item.value+"  "+item.help)
	}
	return strings.Join(append(lines, c.tr("Try /tasks --help or /schedule Every Monday at 9 am summarize progress", "试试 /tasks --help 或 /schedule 每周一上午九点整理工作进展")), "\n")
}

func (c *client) runLine(ctx context.Context, line string) error {
	if !strings.HasPrefix(line, "/") {
		if d := host.ParseTaskText(line); d.Kind != "" {
			c.draft = &d
			return c.output(nil, c.tr("Saved as a draft. Use /draft to review or /chat to ask instead.", "仅生成草稿。使用 /draft 查看计划，或 /chat 作为普通消息发送。")+"\n"+d.Goal)
		}
		return c.chat(ctx, []string{line})
	}
	args, err := splitCommand(strings.TrimPrefix(line, "/"))
	if err != nil {
		return err
	}
	name, args := args[0], args[1:]
	switch name {
	case "model":
		if len(args) == 0 {
			return invalid
		}
		if err = c.selectModel(ctx, strings.Join(args, " ")); err != nil {
			return err
		}
		if !c.state.AllowWrite && c.mode == "auto" {
			c.mode = "ask"
		}
		return c.output(nil, c.state.Active.Label)
	case "project":
		if len(args) == 0 {
			return c.output(nil, c.folder)
		}
		if err = c.choose(ctx, strings.Join(args, " ")); err != nil {
			return err
		}
		if err = c.setMode(ctx, "ask"); err != nil {
			return err
		}
		return c.output(nil, c.folder)
	case "mode":
		if len(args) != 1 {
			return invalid
		}
		if err = c.project(ctx); err != nil {
			return err
		}
		if err = c.selectModel(ctx, c.model); err != nil {
			return err
		}
		if err = c.setMode(ctx, args[0]); err != nil {
			return err
		}
		return c.output(nil, c.tr("Mode", "模式")+" · "+c.mode)
	case "review", "reject":
		return c.review(ctx, args, name == "reject")
	case "undo":
		if len(args) != 0 {
			return invalid
		}
		return c.undo(ctx)
	case "new":
		if len(args) != 0 {
			return invalid
		}
		if err = c.project(ctx); err != nil {
			return err
		}
		if err = c.update(c.host.Chat(c.state.Revision, host.ChatRequest{Action: "new"})); err != nil {
			return err
		}
		c.draft = nil
		c.mode = "ask"
		if c.state.AllowWrite {
			if err = c.setMode(ctx, "ask"); err != nil {
				return err
			}
		}
		if c.model != "" {
			if err = c.selectModel(ctx, c.model); err != nil {
				return err
			}
		}
		return c.output(nil, c.tr("New conversation", "已开启新对话"))
	case "draft":
		if c.draft == nil {
			return notFound
		}
		if len(args) > 1 {
			return invalid
		}
		if len(args) == 1 && args[0] == "discard" {
			c.draft = nil
			return c.output(nil, c.tr("Draft discarded", "已丢弃草稿"))
		}
		opt := planOptions{zone: localZone()}
		if len(args) == 1 {
			opt.zone = args[0]
		}
		if err = c.plan(ctx, *c.draft, opt); err != nil {
			return err
		}
		c.draft = nil
		return nil
	case "chat":
		if len(args) == 0 && c.draft != nil {
			return c.chat(ctx, []string{c.draft.Goal})
		}
		return c.chat(ctx, args)
	case "help":
		return c.output(nil, c.helpText())
	case "计划":
		name = "schedule"
	case "models", "routines", "notifications", "changes", "tasks", "service", "templates", "schedule":
	default:
		return invalid
	}
	return c.execute(ctx, append([]string{name}, args...))
}
