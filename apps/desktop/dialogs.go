package main

import (
	"context"

	"kipivo-mygo/internal/window"
)

// native is the runtime's system shell: the picker, the confirmation prompts
// and the browser the device sign-in page opens in.
var native = window.Native(appName)

func pick(ctx context.Context, folder bool, locale string) (string, error) {
	title := "Choose a trusted executable"
	if folder {
		title = "Open a project folder"
	}
	if locale == "zh-CN" {
		title = "选择受信任的可执行文件"
		if folder {
			title = "打开项目文件夹"
		}
	}
	return native.Open(ctx, folder, title)
}

type prompt struct{ title, detail, accept string }

func confirm(ctx context.Context, kind, locale, folder, extra string) bool {
	if ctx.Err() != nil {
		return false
	}
	cancel := "Cancel"
	prompts := map[string]prompt{
		"merge":          {"Combine the two copies of this project?", "Another window updated local history. This keeps both versions of changed chats and restores chats only present in this window.", "Keep both"},
		"signin":         {"Sign in through this site?", "The browser will ask you to approve a matching code. The desktop session is stored unencrypted on this Mac. Signing in closes local chats, unsaved drafts and terminal tabs.", "Continue"},
		"signout":        {"Sign out of this desktop?", "This closes local chats and terminal tabs and clears unsaved drafts. Saved history and background tasks remain in this account.", "Sign out"},
		"task":           {"Run this task in the background?", "The read-only agent can send the task and project contents to this provider. The instruction and result are saved unencrypted. Work may continue after you sign out or quit.\n" + extra, "Run in background"},
		"cli":            {"Run this installed CLI?", "Program: " + extra + "\nIt runs as your macOS user with its own login and may send data to its provider. Tool limits are not an OS sandbox. Only use a trusted installation.", "Run program"},
		"codex-write":    {"Allow Codex workspace writes?", "Codex can edit files and run commands in its workspace-write sandbox, including temporary directories.", "Allow changes"},
		"pi-write":       {"Allow Pi project edits?", "Pi can use the project edit and write tools for this chat. Shell tools remain disabled.", "Allow changes"},
		"shell":          {"Open a local terminal?", "This shell runs as your macOS user and can modify files outside the project. Only your input reaches it.\n" + extra, "Open terminal"},
		"apply":          {"Apply this edit once?", "Only the reviewed file will be replaced. Chat permissions stay unchanged.\n" + extra, "Apply once"},
		"history":        {"Save chats on this Mac?", "Visible questions, replies, file names and project paths will be saved in a private, unencrypted file for this account or guest. Access grants are never saved.", "Save history"},
		"forget":         {"Delete saved chat history?", "This deletes the local history for this account or guest. The open project stays in memory.", "Delete history"},
		"reopen":         {"Reopen this project?", "Check the project path. The built-in agent starts read-only with no browser access.", "Open project"},
		"switch":         {"Switch projects?", "This closes all chats in memory and revokes access. Saved files stay on disk.", "Switch project"},
		"write":          {"Allow changes in this folder?", "The built-in agent can create and replace text files in this project for this chat. Stopping a reply will not undo saved changes.", "Allow changes"},
		"browser":        {"Allow the agent to use an isolated browser?", "Allowed host: " + extra + "\nThe agent can interact with this site and share page text with your model. Each turn uses a fresh browser session.", "Allow browser"},
		"external":       {"Run this external ACP program?", "Program: " + extra + "\nIt runs as your macOS user and may read or change files outside this folder or contact other services. Only run programs you trust.", "Run program"},
		"acp-permission": {"Run this tool from the external agent?", "The program is asking to act for this turn. Allow only a step you understand.\n" + extra, "Allow once"},
		"acp-write":      {"Let the external agent write this file?", "The file is inside the current project. Approving replaces it once.\n" + extra, "Write once"},
		"acp-shell":      {"Let the external agent run this command?", "It runs as your macOS user in the project folder.\n" + extra, "Run once"},
	}
	if locale == "zh-CN" {
		cancel = "取消"
		prompts = map[string]prompt{
			"merge":          {"合并此项目的两份记录？", "其他窗口已更新本地记录。修改过的对话会保留两个版本，仅在当前窗口存在的对话也会重新保存。", "保留两份"},
			"signin":         {"通过此站点登录？", "请在浏览器中确认核对码一致后授权。桌面会话将以未加密文件保存在此 Mac 上。登录会关闭本地聊天、终端并清除未保存的草稿。", "继续"},
			"signout":        {"退出桌面账号？", "将关闭本地聊天和终端，清除未保存的草稿。已保存的记录和后台任务仍归此账号所有。", "退出登录"},
			"task":           {"允许在后台运行此任务？", "只读智能体可能向此服务发送任务和项目内容。任务目标和结果会以未加密文件保存在本机，退出账号或应用后仍可继续执行。\n" + extra, "允许后台运行"},
			"cli":            {"运行已安装的命令行工具？", "程序：" + extra + "\n此程序以你的 macOS 身份运行，使用自己的登录信息，可能把数据发给其模型服务。工具限制不等于系统沙箱，请确认安装来源可靠。", "运行程序"},
			"codex-write":    {"允许 Codex 修改工作区？", "Codex 可以在工作区写入沙箱内修改文件和运行命令，也可写入临时目录。", "允许修改"},
			"pi-write":       {"允许 Pi 修改项目文件？", "Pi 可在当前对话中使用项目编辑和写入工具。Shell 工具保持关闭。", "允许修改"},
			"shell":          {"打开本地终端？", "此终端以你的 macOS 身份运行，可修改项目外的文件。智能体无法向终端输入命令。\n" + extra, "打开终端"},
			"apply":          {"仅应用这一次修改？", "只替换已预览的文件，对话权限保持不变。\n" + extra, "应用一次"},
			"history":        {"在此 Mac 保存对话？", "将为当前账号或访客以未加密的本地文件保存可见的提问、回复、文件名和项目路径。不会保存授权。", "保存记录"},
			"forget":         {"删除本地对话记录？", "将删除当前账号或访客在本机的所有已保存对话。当前项目仍保留在内存中。", "删除记录"},
			"reopen":         {"重新打开项目？", "请核对项目路径。内置智能体默认只读，浏览器权限关闭。", "打开项目"},
			"switch":         {"切换项目？", "切换后会关闭内存中的所有对话并撤销授权。已经写入磁盘的文件会保留。", "切换项目"},
			"write":          {"允许修改此项目的文件？", "内置智能体可在本次对话中创建和替换项目内的文本文件。停止回复不会撤销已保存的修改。", "允许写入"},
			"browser":        {"允许使用隔离浏览器？", "授权站点：" + extra + "\n智能体可操作该站点，并将页面文字发给所选模型。每轮使用独立的临时浏览器会话。", "允许浏览"},
			"external":       {"运行此外部 ACP 程序？", "程序：" + extra + "\n它以你的 macOS 身份运行，可以读写项目以外的文件或连接网络。仅运行你信任的程序。", "运行程序"},
			"acp-permission": {"允许外部智能体使用此工具？", "该程序正在请求在本轮中执行操作。请只允许你理解的操作。\n" + extra, "允许一次"},
			"acp-write":      {"允许外部智能体写入此文件？", "该文件位于当前项目内，确认后只会替换一次。\n" + extra, "写入一次"},
			"acp-shell":      {"允许外部智能体运行此命令？", "它将以此 Mac 的用户身份在项目目录中运行。\n" + extra, "运行一次"},
		}
	}
	text, ok := prompts[kind]
	if !ok {
		return false
	}
	accepted, err := native.Ask(ctx, text.title, text.detail+"\n\n"+folder, text.accept, cancel)
	return err == nil && ctx.Err() == nil && accepted
}
