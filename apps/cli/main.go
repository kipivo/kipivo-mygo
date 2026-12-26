// Command kipivo exposes the Go Host through a terminal or a pipe.
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"unicode"
	"unicode/utf8"

	"github.com/spf13/cobra"
	"golang.org/x/term"
	"kipivo-mygo/internal/host"
)

var version = "dev"

func main() { os.Exit(mainCode()) }
func mainCode() int {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	args := os.Args[1:]
	if len(args) == 2 && args[0] == host.ServiceFlag {
		r, err := host.TerminalRuntime(args[1])
		if err != nil || r.RunService(ctx) != nil {
			return 1
		}
		return 0
	}
	inTTY := term.IsTerminal(int(os.Stdin.Fd()))
	interactive := inTTY && term.IsTerminal(int(os.Stdout.Fd())) && term.IsTerminal(int(os.Stderr.Fd()))
	lang := os.Getenv("LC_ALL")
	if lang == "" {
		lang = os.Getenv("LC_MESSAGES")
	}
	if lang == "" {
		lang = os.Getenv("LANG")
	}
	c := &client{in: os.Stdin, out: os.Stdout, errOut: os.Stderr, inTTY: inTTY, interactive: interactive, profile: "prod", locale: language(lang), folder: ".", mode: "ask"}
	defer c.close()
	if interactive {
		reader := bufio.NewReader(os.Stdin)
		c.prompt = func(ctx context.Context, text string) bool {
			if ctx.Err() != nil {
				return false
			}
			fmt.Fprintf(c.errOut, "\n%s\n%s ", safe(text), c.tr("Confirm [y/N]", "确认操作 [y/N]"))
			response := make(chan bool, 1)
			go func() {
				line, err := reader.ReadString('\n')
				response <- err == nil && strings.EqualFold(strings.TrimSpace(line), "y")
			}()
			select {
			case <-ctx.Done():
				return false
			case ok := <-response:
				return ok && ctx.Err() == nil
			}
		}
	}
	err := c.execute(ctx, args)
	if err == nil {
		return 0
	}
	code, message := c.diagnostic(err)
	if c.json {
		_ = json.NewEncoder(c.errOut).Encode(map[string]string{"error": code, "message": message})
	} else {
		fmt.Fprintln(c.errOut, "kipivo:", message)
	}
	if ctx.Err() != nil || code == "STOPPED" {
		return 130
	}
	if code == "INVALID_INPUT" {
		return 2
	}
	return 1
}

func language(s string) string {
	if strings.HasPrefix(strings.ToLower(s), "zh") {
		return "zh-CN"
	}
	return "en"
}
func (c *client) tr(en, zh string) string {
	if c.locale == "zh-CN" {
		return zh
	}
	return en
}

// The terminal interprets control sequences even when the input comes
// from a remote model, a diff, or a filename. Keep only printable text.
func safe(text string) string {
	return strings.Map(func(r rune) rune {
		switch {
		case r == '\n' || r == '\t':
			return r
		case unicode.IsControl(r) || unicode.In(r, unicode.Bidi_Control):
			return -1
		default:
			return r
		}
	}, text)
}

var (
	invalid  = errors.New("INVALID_INPUT")
	denied   = errors.New("ACCESS_REQUIRED")
	notFound = errors.New("NOT_FOUND")
	noModel  = errors.New("NO_MODEL")
	errRun   = errors.New("TASK_FAILED")
	errTime  = errors.New("SCHEDULE_INVALID")
)

func (c *client) diagnostic(err error) (string, string) {
	code := err.Error()
	var msg string
	switch code {
	case "INVALID_INPUT":
		msg = c.tr("Check the arguments or use --help.", "请检查参数，或使用 --help 查看帮助。")
	case "ACCESS_REQUIRED":
		msg = c.tr("Not approved. Confirm in an interactive terminal.", "未获授权，请在交互终端中确认。")
	case "NOT_FOUND":
		msg = c.tr("No unique match. Check the name or ID.", "找不到唯一匹配项，请核对名称或 ID。")
	case "NO_MODEL":
		msg = c.tr("Connect a model with kipivo models add or /connect.", "请使用 kipivo models add 或 /connect 连接模型。")
	case "KIPIVO_CONFIG":
		msg = c.tr("Check your connection and select a model again with /model or --model.", "请检查模型连接，使用 /model 或 --model 重新选择模型。")
	case "KIPIVO_FAILED":
		msg = c.tr("The model request failed. Check the connection and model.", "模型请求失败，请检查连接和模型。")
	case "PROJECT_UNAVAILABLE":
		msg = c.tr("Choose a project folder outside your private profile.", "请指定项目文件夹，不能包含私有配置目录。")
	case "RUNTIME_MISSING":
		msg = c.tr("Missing runtime. Install the full folder including Helpers.", "运行组件缺失，请安装包含 Helpers 的完整目录。")
	case "BUSY":
		msg = c.tr("Another operation or worker is active.", "另一个操作或后台进程正在运行。")
	case "KIPIVO_LIMIT":
		msg = c.tr("The request or task history reached its limit.", "请求或任务记录已超出限制。")
	case "TIMEOUT":
		msg = c.tr("The request timed out.", "请求超时。")
	case "STOPPED":
		msg = c.tr("Stopped.", "已停止。")
	case "SESSION_CHANGED":
		msg = c.tr("The item changed. Refresh and try again.", "内容已变更，请刷新后重试。")
	case "TASK_FAILED", "TASKS_IN_USE":
		msg = c.tr("Check the task status and running service.", "请检查任务状态和后台服务。")
	case "WORKTREE_ATTACHED":
		msg = c.tr("Review the copy with changes --task. After removing it with Git, run tasks release ID.", "请用 changes --task 审阅副本。用 Git 移除副本后，执行 tasks release ID 解除关联。")
	case "WORKTREE_FAILED", "WORKTREE_MISSING", "WORKTREE_CHANGED", "WORKTREE_DIRTY":
		msg = c.tr("Check the Git working copy before continuing.", "请先检查 Git 独立副本。")
	case "WORKTREE_GIT":
		msg = c.tr("Install Git and use a repository with a commit.", "请安装 Git 并使用至少有一次提交的仓库。")
	case "SCHEDULE_INVALID":
		msg = c.tr("Specify a valid future time and time zone with --zone. Try schedule --help.", "请指定有效的未来时间和 --zone 时区，可用 schedule --help 查看帮助。")
	case "PATCH_CHANGED":
		msg = c.tr("File changed. Review the latest diff before applying.", "文件已变更，请重新检查差异。")
	case "PATCH_INVALID":
		msg = c.tr("The patch is invalid or no longer pending.", "补丁无效或已经处理。")
	case "GIT_UNAVAILABLE":
		msg = c.tr("Open a Git project to inspect changes.", "请打开 Git 项目以查看变更。")
	case "FILE_UNAVAILABLE":
		msg = c.tr("This file cannot be previewed.", "无法预览这个文件。")
	case "STORE_FAILED":
		msg = c.tr("Check the permissions on the private profile.", "请检查私有配置目录的权限。")
	case "CHAT_LIMIT":
		msg = c.tr("Start a fresh conversation with /new.", "使用 /new 开始新对话。")
	default:
		if errors.Is(err, context.Canceled) {
			return "STOPPED", c.tr("Stopped.", "已停止。")
		}
		// Never print raw Cobra errors, subprocess output or provider diagnostics.
		return "FAILED", c.tr("Operation failed. Check your inputs and local configuration.", "操作失败，请检查输入和本机配置。")
	}
	return code, msg
}

// Noninteractive stdin is read once per process. An upstream writer may
// leave the pipe open and a blocking read need not wake on SIGINT/SIGTERM.
func readText(ctx context.Context, in io.Reader, limit int) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	done := make(chan []byte, 1)
	go func() {
		data, err := io.ReadAll(io.LimitReader(in, int64(limit*4+1)))
		if err != nil {
			data = nil
		}
		done <- data
	}()
	select {
	case <-ctx.Done():
		return "", ctx.Err()
	case data := <-done:
		if err := ctx.Err(); err != nil {
			return "", err
		}
		if data == nil || !utf8.Valid(data) || utf8.RuneCount(data) > limit || strings.IndexByte(string(data), 0) >= 0 {
			return "", invalid
		}
		return strings.TrimSpace(string(data)), nil
	}
}

// Cobra discovers subcommands before parsing flags. Route explicit single
// prompts to chat before that lookup so "-p tasks" remains a question.
func invocation(args []string) []string {
	for i := 0; i < len(args); i++ {
		switch args[i] {
		case "-p", "--print":
			next := append([]string(nil), args...)
			next[i] = "chat"
			return next
		case "-C", "--project", "-m", "--model", "--profile", "--lang", "--mode":
			i++
		case "--":
			return args
		default:
			if !strings.HasPrefix(args[i], "-") {
				return args
			}
		}
	}
	return args
}

func (c *client) execute(ctx context.Context, args []string) error {
	if !c.inTUI {
		args = invocation(args)
		// Cobra handles help before running the command. Build the descriptions
		// in the requested language, leaving flag validation to Cobra.
		for i, arg := range args {
			if arg == "--" {
				break
			}
			value, found := strings.CutPrefix(arg, "--lang=")
			if arg == "--lang" && i+1 < len(args) {
				value, found = args[i+1], true
			}
			if found && (value == "en" || value == "zh-CN") {
				c.locale = value
			}
		}
	}
	root := c.commands()
	root.SetArgs(args)
	root.SetOut(c.out)
	root.SetErr(c.errOut)
	root.SilenceErrors = true
	root.SilenceUsage = true
	root.CompletionOptions.DisableDefaultCmd = true
	root.SetFlagErrorFunc(func(*cobra.Command, error) error { return invalid })
	started := false
	root.PersistentPreRunE = func(_ *cobra.Command, _ []string) error {
		started = true
		if c.locale != "zh-CN" && c.locale != "en" || c.profile != "prod" && c.profile != "dev" || c.mode != "ask" && c.mode != "review" && c.mode != "auto" {
			return invalid
		}
		return nil
	}
	err := root.ExecuteContext(ctx)
	if err != nil && !started {
		return invalid
	}
	return err
}

type action func(context.Context, []string) error

func command(use, short string, run action) *cobra.Command {
	return &cobra.Command{Use: use, Short: short, RunE: func(cmd *cobra.Command, args []string) error { return run(cmd.Context(), args) }}
}

func (c *client) commands() *cobra.Command {
	var printOnly bool
	root := command("kipivo [prompt]", c.tr("Chat with your project", "在终端中与项目对话"), func(ctx context.Context, args []string) error {
		if len(args) == 0 && !printOnly && !c.json && c.interactive && !c.inTUI {
			return c.startTUI(ctx)
		}
		return c.chat(ctx, args)
	})
	root.Example = c.tr(
		"  kipivo\n  kipivo -p \"Summarize this project\"\n  kipivo models add --help\n  kipivo schedule --dry-run \"Every Monday at 9 am prepare a report\"",
		"  kipivo\n  kipivo -p \"概括这个项目\"\n  kipivo models add --help\n  kipivo schedule --dry-run \"每周一上午九点整理周报\"",
	)
	root.Args = cobra.ArbitraryArgs
	root.Version = version
	root.SetVersionTemplate("kipivo {{.Version}}\n")
	if !c.inTUI {
		flags := root.PersistentFlags()
		flags.StringVarP(&c.folder, "project", "C", c.folder, c.tr("project directory", "项目目录"))
		flags.StringVarP(&c.model, "model", "m", c.model, c.tr("model name or ID", "模型名称或 ID"))
		flags.StringVar(&c.profile, "profile", c.profile, "prod | dev")
		flags.StringVar(&c.locale, "lang", c.locale, "en | zh-CN")
		flags.BoolVar(&c.json, "json", false, c.tr("machine-readable output, no prompts", "JSON 输出，禁止交互确认"))
		flags.StringVar(&c.mode, "mode", c.mode, "ask | review | auto")
		root.Flags().BoolVarP(&printOnly, "print", "p", false, c.tr("answer once and exit", "回答一次后退出"))
	}
	chat := command("chat [prompt]", c.tr("Ask once or read stdin", "单次问答或读取管道输入"), c.chat)
	root.AddCommand(chat, c.models(), c.tasks(), c.routines(), c.schedule(), c.templates(), c.notifications(), c.service(), c.changes())
	if !c.inTUI {
		serve := command("serve", c.tr("Run the local worker in the foreground", "在前台运行任务服务"), func(ctx context.Context, args []string) error {
			if len(args) > 0 {
				return invalid
			}
			r, err := host.TerminalRuntime(c.profile)
			if err != nil {
				return err
			}
			return r.Serve(ctx)
		})
		root.AddCommand(serve)
	}
	return root
}
