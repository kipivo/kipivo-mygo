package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"path/filepath"
	"strings"

	"github.com/spf13/cobra"
	"kipivo-mygo/internal/agent"
	"kipivo-mygo/internal/host"
)

// A client belongs to one process and one foreground operation at a time.
// The TUI only receives immutable snapshots while a command holds the Host.
type client struct {
	in                                   io.Reader
	out, errOut                          io.Writer
	inTTY, interactive, json, inTUI      bool
	profile, folder, locale, model, mode string
	runtime                              host.Runtime
	host                                 *host.Host
	state                                host.State
	picked                               string
	switchDeclined                       bool
	upcoming, reviewDiff                 string
	prompt                               func(context.Context, string) bool
	emit                                 func(host.Event)
	draft                                *agent.TaskDraft
}

func (c *client) close() {
	if c.host != nil {
		c.host.Close()
	}
}
func (c *client) output(value any, plain string) error {
	if c.json {
		return json.NewEncoder(c.out).Encode(value)
	}
	_, err := fmt.Fprintln(c.out, safe(plain))
	return err
}
func (c *client) confirm(ctx context.Context, kind, _, path, detail string) bool {
	if !c.interactive || c.json || c.prompt == nil || ctx.Err() != nil {
		return false
	}
	var title string
	switch kind {
	case "task":
		title = c.tr("Run this read-only task? The model can read project files and charge for the run.", "运行只读任务？模型可以读取项目文件，可能产生费用。")
	case "task-worktree":
		title = c.tr("Create a Git working copy and allow edits there? Model usage may incur charges.", "创建 Git 独立副本并允许在副本中修改文件？模型调用可能收费。")
	case "task-forget-copy":
		title = c.tr("Unlink this missing working copy from the task? Keep the branch and all files.", "解除任务和已移走副本的关联？保留分支和所有文件。")
	case "routine":
		title = c.tr("Enable recurring read-only access? Each run can send files to this model and incur charges, even after exit.", "启用周期只读任务？退出后仍会运行，每次可发送文件给该模型并产生费用。")
	case "apply":
		title = c.tr("Apply this reviewed change once?", "仅应用这一次修改？")
	case "write":
		title = c.tr("Allow the model to create and edit files in this project for this chat?", "允许模型在本次对话中直接新建和修改项目文件？")
	case "undo":
		title = c.tr("Undo the last batch of edits?", "撤销上一次文件修改？")
	case "switch":
		title = c.tr("Switch project and clear this conversation?", "切换项目并清空当前对话？")
	default:
		return false
	}
	if kind == "apply" {
		if c.reviewDiff == "" {
			return false
		}
		detail += "\n" + c.reviewDiff
	}
	if c.upcoming != "" && (kind == "routine" || kind == "task" || kind == "task-worktree") {
		detail += "\n" + c.upcoming
	}
	approved := c.prompt(ctx, safe(strings.TrimSpace(title+"\n"+path+"\n"+detail)))
	if kind == "switch" {
		c.switchDeclined = !approved
	}
	return approved
}
func (c *client) open(ctx context.Context) error {
	if c.host != nil {
		return nil
	}
	r, err := host.TerminalRuntime(c.profile)
	if err != nil {
		return err
	}
	c.runtime = r
	dialogs := host.Dialogs{Pick: func(context.Context, bool, string) (string, error) { return c.picked, nil }, Confirm: c.confirm}
	h := host.New(r, dialogs)
	state, err := h.Open(ctx)
	if err != nil {
		h.Close()
		return err
	}
	c.host, c.state = h, state
	return nil
}
func (c *client) update(s host.State, err error) error {
	if err == nil {
		c.state = s
	}
	return err
}
func (c *client) choose(ctx context.Context, path string) error {
	if err := c.open(ctx); err != nil {
		return err
	}
	dir, err := filepath.Abs(path)
	if err != nil {
		return invalid
	}
	c.picked = dir
	c.switchDeclined = false
	if err = c.update(c.host.Choose(ctx, c.state.Revision, c.locale)); err != nil {
		return err
	}
	if c.switchDeclined {
		return denied
	}
	if c.state.Project == "" {
		return errors.New("PROJECT_UNAVAILABLE")
	}
	c.folder = dir
	c.draft = nil
	return nil
}
func (c *client) project(ctx context.Context) error {
	if err := c.open(ctx); err != nil {
		return err
	}
	if c.state.Project == "" {
		return c.choose(ctx, c.folder)
	}
	return nil
}
func (c *client) profileID(name string) (string, error) {
	if len(c.state.Profiles) == 0 {
		return "", noModel
	}
	active := name == ""
	if active {
		name = c.state.Active.Source
	}
	for _, v := range c.state.Profiles {
		if name == v.ID {
			return v.ID, nil
		}
	}
	if active {
		return "", errors.New("KIPIVO_CONFIG")
	}
	var id string
	for _, v := range c.state.Profiles {
		if strings.EqualFold(name, v.Name) || name == v.Model {
			if id != "" {
				return "", notFound
			}
			id = v.ID
		}
	}
	if id == "" {
		return "", notFound
	}
	return id, nil
}
func (c *client) selectModel(ctx context.Context, name string) error {
	if err := c.open(ctx); err != nil {
		return err
	}
	id, err := c.profileID(name)
	if err != nil {
		return err
	}
	if id != c.state.Active.Source {
		if c.state.AllowWrite {
			if err = c.setMode(ctx, "ask"); err != nil {
				return err
			}
		}
		if err = c.update(c.host.Chat(c.state.Revision, host.ChatRequest{Action: "model", Source: id})); err != nil {
			return err
		}
		c.draft = nil
	}
	c.model = id
	return nil
}
func (c *client) setMode(ctx context.Context, mode string) error {
	if mode != "ask" && mode != "review" && mode != "auto" {
		return invalid
	}
	if mode == "auto" && (!c.interactive || c.json) {
		return denied
	}
	if c.state.AllowWrite != (mode == "auto") {
		if err := c.update(c.host.Grant(ctx, c.state.Revision, host.Grant{Kind: "write", Enabled: mode == "auto", Locale: c.locale})); err != nil {
			return err
		}
		if c.state.AllowWrite != (mode == "auto") {
			return denied
		}
	}
	c.mode = mode
	return nil
}
func (c *client) chat(ctx context.Context, args []string) error {
	input := strings.TrimSpace(strings.Join(args, " "))
	if !c.inTTY && !c.inTUI {
		data, err := readText(ctx, c.in, 16000)
		if err != nil {
			return err
		}
		input = strings.TrimSpace(input + "\n\n" + data)
	}
	if input == "" {
		return invalid
	}
	if err := c.project(ctx); err != nil {
		return err
	}
	if err := c.selectModel(ctx, c.model); err != nil {
		return err
	}
	if err := c.setMode(ctx, c.mode); err != nil {
		return err
	}
	var draft *agent.TaskDraft
	c.draft = nil
	request := host.TurnRequest{Question: input, Revision: c.state.Revision, Locale: c.locale, Patch: c.mode == "review"}
	if err := c.update(c.host.Send(ctx, request, func(e host.TurnEvent) error {
		if e.Type == "task-draft" {
			draft = e.Draft
		}
		if c.emit != nil {
			c.emit(e.Event)
		}
		return ctx.Err()
	})); err != nil {
		return err
	}
	if len(c.state.Messages) == 0 {
		return errors.New("KIPIVO_FAILED")
	}
	msg := c.state.Messages[len(c.state.Messages)-1]
	if msg.Error != "" {
		if msg.Error == "KIPIVO_CONFIG" {
			c.model, c.mode = "", "ask"
		}
		return errors.New(msg.Error)
	}
	c.draft = draft
	// Never expose the original question, stored settings or an unfiltered Host state.
	type reply struct {
		Answer    string           `json:"answer"`
		Proposals []host.Proposal  `json:"proposals,omitempty"`
		Draft     *agent.TaskDraft `json:"draft,omitempty"`
	}
	answer := msg.Answer
	if draft != nil && !c.json {
		answer += "\n" + c.tr("Draft only (not scheduled)", "仅为草稿，尚未启用") + " · " + draft.Title
		if c.inTUI {
			answer += " · /draft"
		}
	}
	if len(msg.Proposals) > 0 && c.inTUI {
		answer += "\n" + c.tr("Review edits", "审阅修改") + " · /review · /reject"
	}
	if err := c.output(reply{msg.Answer, msg.Proposals, draft}, answer); err != nil {
		return err
	}
	if len(msg.Proposals) > 0 && !c.inTUI && c.interactive && !c.json && c.mode == "review" {
		return c.review(ctx, nil, false)
	}
	return nil
}

func (c *client) models() *cobra.Command {
	list := func(ctx context.Context, args []string) error {
		if len(args) != 0 {
			return invalid
		}
		if err := c.open(ctx); err != nil {
			return err
		}
		lines := make([]string, 0, len(c.state.Profiles))
		for _, p := range c.state.Profiles {
			mark := " "
			if p.ID == c.state.Active.Source {
				mark = "*"
			}
			lines = append(lines, fmt.Sprintf("%s %s  %s  %s", mark, p.ID, p.Name, p.Model))
		}
		if len(lines) == 0 {
			lines = append(lines, c.tr("No models yet. Run kipivo models add --help.", "暂无模型，使用 kipivo models add --help 查看连接方式。"))
		}
		return c.output(c.state.Profiles, strings.Join(lines, "\n"))
	}
	cmd := command("models", c.tr("Manage saved model connections", "管理模型连接"), list)
	var v host.ProviderInput
	var key bool
	add := command("add", c.tr("Save a model. Pipe secrets via --key-stdin.", "保存模型，密钥通过 --key-stdin 输入。"), func(ctx context.Context, args []string) error {
		if len(args) > 0 || v.Name == "" || v.Model == "" || v.BaseURL == "" {
			return invalid
		}
		if key {
			if c.inTTY || c.inTUI {
				return invalid
			}
			k, err := readText(ctx, c.in, 4096)
			if err != nil {
				return err
			}
			if k == "" || strings.ContainsAny(k, "\r\n") {
				return invalid
			}
			v.Key = k
		}
		return c.saveModel(ctx, v)
	})
	add.Flags().StringVar(&v.Name, "name", "", "display name")
	add.Flags().StringVar(&v.Model, "model", "", "model ID")
	add.Flags().StringVar(&v.BaseURL, "base-url", "", "API base URL")
	add.Flags().StringVar(&v.API, "api", "", "API protocol")
	add.Flags().IntVar(&v.ContextWindow, "context-window", 32768, "context tokens")
	add.Flags().BoolVar(&key, "key-stdin", false, "read API key from stdin")
	remove := command("remove ID", c.tr("Remove a saved connection", "移除模型"), func(ctx context.Context, args []string) error {
		if len(args) != 1 {
			return invalid
		}
		if err := c.open(ctx); err != nil {
			return err
		}
		id, err := c.profileID(args[0])
		if err != nil {
			return err
		}
		if !c.approve(ctx, c.tr("Remove model?", "移除模型？")+"\n"+id) {
			return denied
		}
		if c.state.AllowWrite && id == c.state.Active.Source {
			if err = c.setMode(ctx, "ask"); err != nil {
				return err
			}
		}
		if err := c.update(c.host.Provider(ctx, c.state.Revision, host.ProviderInput{Type: "remove", ID: id})); err != nil {
			return err
		}
		c.model = c.state.Active.Source
		c.draft = nil
		return c.output(map[string]string{"removed": id}, c.tr("Removed", "已移除")+" · "+id)
	})
	cmd.AddCommand(command("list", cmd.Short, list), add, remove)
	return cmd
}
func (c *client) approve(ctx context.Context, title string) bool {
	return c.interactive && !c.json && c.prompt != nil && ctx.Err() == nil && c.prompt(ctx, safe(title))
}
func (c *client) saveModel(ctx context.Context, v host.ProviderInput) error {
	if err := c.open(ctx); err != nil {
		return err
	}
	v.Type = "save"
	if c.state.AllowWrite {
		if err := c.setMode(ctx, "ask"); err != nil {
			return err
		}
	}
	if err := c.update(c.host.Provider(ctx, c.state.Revision, v)); err != nil {
		return err
	}
	c.model = c.state.Active.Source
	c.draft = nil
	for _, p := range c.state.Profiles {
		if p.ID == c.model {
			return c.output(p, c.tr("Saved", "已保存")+" · "+p.Name+" · "+p.Model)
		}
	}
	return noModel
}
