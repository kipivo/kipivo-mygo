//go:build e2e

package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// The first prompt has no worker events yet. Escape must use the host's
// started event and the same draft must remain usable at the same revision.
func (v view) retryCancelledApproval() {
	v.t.Helper()
	entered := make(chan struct{})
	pauseACPApproval <- entered
	v.fill(".composer textarea", "Synthetic test")
	v.click("[data-test=send]")
	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		v.t.Fatal("missing initial ACP approval")
	}
	v.wait("stop before approval", `document.querySelector("[data-test=stop]")`)
	v.key("Escape", false)
	v.wait("cancelled approval restored draft", `document.querySelector(".composer textarea").value==="Synthetic test" && !document.querySelector(".pair") && document.querySelector("[data-test=send]")`)
	v.click("[data-test=send]")
}

func (v view) workbench() {
	t := v.t
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Messages []struct {
				Role    string
				Content json.RawMessage
			}
			Tools []struct{ Function struct{ Name string } }
		}
		if json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body) != nil || len(body.Messages) == 0 {
			http.Error(w, "invalid", 400)
			return
		}
		last := string(body.Messages[len(body.Messages)-1].Content)
		if len(body.Tools) != 5 {
			t.Error("unexpected tool grant")
		}
		answer := "Background result"
		if strings.Contains(last, "Propose edits only") {
			answer = "```diff\n--- a/review.txt\n+++ b/review.txt\n@@ -1 +1 @@\n-before\n+approved\n```"
		}
		w.Header().Set("Content-Type", "text/event-stream")
		io.WriteString(w, "data: ")
		_ = json.NewEncoder(w).Encode(map[string]any{"model": "sample", "object": "chat.completion.chunk", "id": "f", "created": 1, "choices": []any{map[string]any{"index": 0, "delta": map[string]any{"role": "assistant", "content": answer}, "finish_reason": "stop"}}})
		io.WriteString(w, "\ndata: [DONE]\n\n")
	}))
	defer server.Close()
	v.click("[data-test=history]")
	v.wait("history enabled", `document.querySelector("[data-test=history]").ariaChecked==="true"`)
	v.click("[data-test=settings]")
	// An external source opens the add-provider form directly.
	v.wait("new read only connection", `document.querySelector("input[name=name]").value===""`)
	v.fill("input[name=name]", "Read-only fixture")
	v.fill("input[name=model]", "sample")
	v.fill("input[name=baseUrl]", server.URL+"/v1")
	v.click("dialog button[type=submit]")
	v.wait("read only model", `!document.querySelector("dialog")&&document.querySelector(".model").textContent.includes("Read-only fixture")`)
	v.click("[data-test=request-patch]")
	v.fill(".composer textarea", "Propose a patch")
	v.click("[data-test=send]")
	v.click("[data-test=proposal]")
	v.wait("patch preview", `document.querySelector(".diff-content")?.textContent.includes("+approved")`)
	v.capture("review")
	v.click(".review-wrap .secondary")
	v.wait("editor", `document.querySelector(".edit-patch")`)
	v.fill(".edit-patch", "--- a/review.txt\n+++ b/review.txt\n@@ -1 +1 @@\n-before\n+approved once\n")
	v.click(".review-wrap .primary")
	v.wait("updated patch", `document.querySelector(".diff-content")?.textContent.includes("+approved once")`)
	v.click(".review-wrap .primary")
	v.wait("accepted", `!document.querySelector("dialog")&&document.querySelector(".proposal").disabled&&!document.querySelector(".access-on")`)
	data, err := os.ReadFile(filepath.Join(fixtureFolder, "review.txt"))
	check(t, err)
	if string(data) != "approved once\n" {
		t.Fatal("reviewed edit was not applied")
	}
	v.click("[data-test=tasks]")
	v.click("[data-test=new-task]")
	v.wait("task form", `document.querySelector("input[name=title]")`)
	v.fill("input[name=title]", "Inspect this project")
	v.fill("textarea[name=goal]", "Describe the files")
	v.capture("task-form")
	v.click("[data-test=run-task]")
	v.wait("read-only task", `document.querySelector("[data-test=task-status]")?.dataset.state==="done"&&document.querySelector(".task-detail .markdown")?.textContent.includes("Background result")`)
	v.capture("tasks")
	v.click("[data-test=delete-task]")
	v.click("[data-test=confirm-task]")
	v.wait("task removed", `document.querySelector(".task-empty")`)
	v.click("dialog .modal-head button")
	v.focus()
	v.click("[data-test=terminal]")
	v.wait("shell", `document.querySelector(".terminal-dock .xterm textarea")`)
	v.wait("shell prompt", `document.querySelector(".terminal-dock .xterm-rows")?.textContent.trim()`)
	v.eval(`document.querySelector(".xterm textarea").dispatchEvent(new InputEvent("input",{data:"printf 'te%sal-ok\\n' rmin\r",inputType:"insertText",bubbles:true}))`)
	v.wait("real PTY output", `document.querySelector(".xterm-rows")?.textContent.includes("terminal-ok")`)
	v.click("[data-test=new-terminal]")
	v.wait("second tab", `document.querySelectorAll(".term-tab").length===2&&document.querySelectorAll(".xterm").length===2`)
	v.click(".term-tab:first-child button")
	v.capture("terminal")
	v.click("[data-test=maximize-terminal]")
	v.wait("maximized terminal", `document.querySelector(".terminal-dock.full")`)
	v.eval(`window.dispatchEvent(new KeyboardEvent("keydown",{ctrlKey:true,code:"Backquote",bubbles:true}))`)
	v.wait("hidden shell", `document.querySelector(".terminal-dock").hidden`)
	v.click("[data-test=terminal]")
	v.wait("tab retention", `!document.querySelector(".terminal-dock").hidden&&document.querySelector(".xterm-rows")?.textContent.includes("terminal-ok")`)
	v.click(".term-tab:first-child .icon")
	v.wait("only second shell", `document.querySelectorAll(".term-tab").length===1`)
	v.click("[data-test=terminal]")
}
func (v view) installedTools() {
	data, err := os.ReadFile("tests/local-cli.mjs")
	check(v.t, err)
	for _, name := range []string{"codex", "pi"} {
		check(v.t, os.WriteFile(filepath.Join(filepath.Dir(fixtureFolder), "test-"+name), data, 0700))
	}
	for _, tool := range []string{"codex", "pi"} {
		v.click("[data-test=settings]")
		v.click(".tabs button:nth-child(2)")
		if tool == "codex" {
			v.click("[data-test=discover]")
		}
		selector := "[data-test=" + tool + "-tool] .primary"
		v.wait("CLI selected", `document.querySelector(`+quote(selector)+`)`)
		if tool == "codex" {
			v.capture("tools")
		}
		v.click(selector)
		v.wait("tool ready", `!document.querySelector("dialog")&&document.querySelector(".model").textContent.includes("CLI")`)
		v.fill(".composer textarea", "fixture prompt")
		v.click("[data-test=send]")
		v.wait("external CLI", `document.querySelector(".markdown")?.textContent.includes("fixture ready")&&!document.querySelector(".create").disabled`)
	}
}
func (v view) accountFlow() {
	v.fill(".composer textarea", "Unsaved draft")
	v.click("[data-test=settings]")
	v.click(".tabs button:nth-child(4)")
	v.click("[data-test=signin]")
	v.wait("device code", `document.querySelector("[data-test=user-code]")?.textContent==="ABCDEFG2"`)
	v.capture("device")
	v.click("[data-test=cancel-login]")
	v.wait("sign-in cancelled", `document.querySelector("[data-test=signin]")`)
	v.click("[data-test=signin]")
	v.wait("signed in", `document.querySelector("[data-test=viewer]")?.textContent==="Ada"`)
	v.wait("account isolation", `!document.querySelector(".terminal-dock")&&!document.querySelector(".composer textarea").value&&document.querySelectorAll(".chat-row").length===1&&document.querySelector("[data-test=history]").ariaChecked==="false"`)
	v.capture("account")
	v.click("[data-test=signout]")
	v.wait("guest restored", `document.querySelector("[data-test=signin]")&&document.querySelector(".recent-project")&&document.querySelector("[data-test=history]").ariaChecked==="true"`)
	v.click("dialog .modal-head button")
	v.click(".recent-project")
	v.wait("reopened", `document.querySelector(".project span").textContent==="sample-project"&&document.querySelectorAll(".chat-row").length>=4`)
	v.w.SetSize(660, 520)
	time.Sleep(200 * time.Millisecond)
	v.wait("no horizontal overflow with new tools", `[...document.querySelectorAll("main,aside,header,.compose-tools,.welcome")].every(n=>n.scrollWidth<=n.clientWidth+1)`)
	v.capture("reopen")
}
