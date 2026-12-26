# Desktop agent runtime

A **turn** starts when the user sends one request. A single turn can include several model requests and tool calls. A **session** can serve several turns. Its lifetime depends on the selected agent and the current grants.

Go owns admission, native consent, cancellation, process lifetime and the visible conversation. For a built-in model, the `kipivo-agent` worker uses Pi Agent Core to decide when to call the model again. Codex, Pi CLI and ACP programs each run their own loop. The WebView uses the same [desktop API](../../apps/desktop/main.go) for all four paths.

## Follow one tool call

Consider a read-only turn where the model asks for the symbols in `demo.ts`. The diagram starts with a selected project and a saved model profile. It shows the successful path with one tool call.

```mermaid
sequenceDiagram
    participant UI as WebView
    participant G as Go host
    participant P as kipivo-agent
    participant M as Model endpoint
    participant R as kipivo-core
    UI->>G: Turn at current revision
    G->>G: Reserve turn and capture grants
    G-->>UI: Started with run ID
    G->>P: Send prompt to selected session
    P->>M: Request with available tools
    M-->>P: Call outline on demo.ts
    P-->>G: Step 1 running
    G-->>UI: Step 1 running
    P->>G: Private outline request
    G->>R: Run outline under the selected root
    R-->>G: Symbols and line ranges
    G-->>P: Bounded tool result
    P-->>G: Step 1 succeeded
    G-->>UI: Step 1 succeeded
    P->>M: Continue with the tool result
    M-->>P: Stream answer
    P-->>G: Answer updates
    G-->>UI: Update pending reply
    P-->>G: Done
    G-->>UI: Return committed state
```

1. **Reserve the turn.** [The controller](../../apps/desktop/src/app/controller.ts) clears the draft. [The turn hook](../../apps/desktop/src/app/use-turn.ts) creates the pending reply and its event channel. [`Host.Send`](../../internal/host/turn.go) checks the revision and project, captures the [selected source](../../internal/host/sources.go) and permissions, and registers cancellation with the [turn manager](../../internal/host/turn_manager.go). Go publishes the new run ID before any approval or launch. Only one foreground turn can own the session. Approval and inference run outside the workspace lock.
2. **Prepare the model request.** [The Go adapter](../../internal/host/source_pi.go) starts or reuses a worker. [The runner](../../packages/agent/src/runner.ts) strips inherited provider environment variables (`OPENAI_*`, `ANTHROPIC_*`, `GEMINI_*`, `GOOGLE_*`, `PI_CACHE_*`) and opens the selected profile on the first prompt. [The model layer](../../packages/agent/src/model.ts) supports four protocols (`openai-completions`, `openai-responses`, `anthropic-messages`, and `google-generative-ai`) with optional reasoning effort and connection probing. [The kernel](../../packages/agent/src/kernel.ts) configures Pi with sequential tools, a request budget, [context compaction](../../packages/agent/src/context.ts), [request-level recovery](../../packages/agent/src/recovery.ts) (one-shot reactive overflow compaction or thinking-block stripping before any visible output streams), and [on-demand project guidance](../../packages/agent/src/jit-instructions.ts) (subdirectory `AGENTS.md` files loaded within strict path and byte budgets and reconciled after compaction or rollback). Pi feeds each tool result into the next model request.
3. **Run the tool.** [`outlineTool`](../../packages/agent/src/structure.ts) asks [the native client](../../packages/agent/src/native-tools.ts) for a symbol list. [Go](../../internal/host/tools.go) checks the project identity and arguments, supplies the root, and limits execution time and output. The [Rust helper](../../crates/core/src/structure.rs) parses the file with Tree-sitter. It runs as a subprocess with no CGo linkage.
4. **Publish the result.** [The Go transcript](../../internal/agent/transcript.go) merges public step updates and accumulates assistant text. The UI can display partial text while the model is still working. Once the adapter returns, Go seals the outcome, checks the revision again and records one exchange. The returned `State` replaces the pending view.

Pi sends the bounded symbol list back to the model. The public step contains a number, kind and status. A model can still quote source material in its answer. Treat visible history as private and use synthetic inputs in diagnostics.

## Where tools run

| Built-in tool         | Execution path                                                                                                                                 | Access                                                               |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `list`, `read`        | [Node project tools](../../packages/agent/src/tools.ts) with line-aware truncation hints and JIT `AGENTS.md` check                             | Selected project with path and file checks                           |
| `read_output`         | [Session output store](../../packages/agent/src/spill.ts) paginates oversized tool outputs by opaque id (`out-N`)                              | Read-only (in-memory bounded buffer; no host paths exposed)          |
| `search`              | [Node search](../../packages/agent/src/search.ts) asks Go to run ripgrep and rechecks matches against readable files                           | Read-only                                                            |
| `outline`, `repo_map` | Go starts `kipivo-core outline` or `kipivo-core map`                                                                                           | Read-only                                                            |
| `write`, `edit`       | Node computes the requested text and sends its expected old-content hash to the Go Host; Go rechecks, atomically replaces and records the file | Requires a workspace write grant; conflicts are rejected             |
| `browser`             | [Go browser session](../../internal/browser/) with a temporary Chrome profile                                                                  | Requires a separate hostname grant and closes at the end of the turn |

The [one-time patch flow](./architecture.md#git-and-one-time-changes) lets the user approve a specific edit after a read-only reply. It leaves the session's write grant unchanged.

Automatic writes are grouped by foreground turn. The Host keeps a bounded in-memory snapshot of the latest completed batch, exposes its file summary in `State.lastWrite`, and allows one guarded undo. Undo compares each current file with the batch's post-write hash and refuses to overwrite a later local edit. The snapshots are cleared when the project or desktop session is reset, so undo is intentionally unavailable after a restart.

Every Pi turn supplies a fresh tool context, including after an undo. A second write to the same path within that turn must match both the current file and the last successful write. Re-reading a local edit cannot absorb it into the old undo snapshot.

The worker checks its saved connection before a request, a retry, a fallback, a summary or a tool call. A removed or changed connection stops the turn with `KIPIVO_CONFIG`. The client then asks for an explicit model selection. A background task checks only its approved connection.

## Keep identifiers separate

| Identifier                 | Lifetime and purpose                                                                                                                                |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `State.revision`           | Workspace version checked at admission and commit. A refused first prompt can leave it unchanged.                                                   |
| `TurnEvent.runId`          | Host-issued ID for one foreground attempt. Only this ID can stop that attempt.                                                                      |
| Pi prompt `id`             | Matches a JSON prompt, abort and terminal response within a worker process.                                                                         |
| Native request `id`        | Matches one private tool request and reply. The Node client allows one outstanding request.                                                         |
| `Event.sequence` on a step | Identifies a public tool row within a turn. Running and completed updates reuse the same number. It cannot order all events or recover missed text. |

The Pi pipes carry both JSON lines and native tool frames prefixed with `0x1e`. In a native reply the first two tabs delimit the ID and status. The remaining text can contain tabs. [Shared examples](../../tests/fixtures/desktop-tools.json) are exercised by [Go](../../internal/host/tools_test.go) and [TypeScript](../../packages/agent/src/native-tools.test.ts).

The [turn stream](../../apps/desktop/src/app/turn-stream.ts) accepts the ID from the first `started` event. It ignores updates for other IDs and removes the ID before updating the pending reply. A stop requested before `started` waits for that ID. Closing the stream discards the queued stop and ignores late acknowledgements. A failed first delivery prevents approval and worker launch.

## When a turn stops

| Observation                | What happened                                                                                                       | What survives                                                                                                                                                                               |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The draft comes back       | Validation, initial approval or session preparation failed before execution.                                        | The controller restores the input. No exchange was appended.                                                                                                                                |
| A reply ends with an error | Execution started and then failed, timed out or stopped.                                                            | Go can commit the partial text and steps with an error. The built-in kernel restores its previous messages on an uncommitted prompt. Completed file writes remain on disk.                  |
| Stop returns `true`        | The active turn accepted its first matching cancellation before its outcome was sealed.                             | Wait for the original turn to settle. A late approval cannot start the cancelled operation.                                                                                                 |
| A worker disappears        | [Process cleanup](../../internal/host/source_child.go) closes the session. The next request can start a new worker. | [`withHistory`](../../internal/host/workspace_conversation.go) can quote a bounded selection of successful visible exchanges. Failed requests are never automatically replayed by the host. |

A live worker retains its own context. A fresh worker cannot reconstruct hidden tool results or compaction notes from visible exchanges. Switching projects, chats or sources clears grants and disconnects the old session. [Saved history](./architecture.md#persistence-and-isolation) is optional and restored external chats are disconnected.

### External sessions

- [Codex](../../internal/host/source_codex.go) runs one child per prompt. A thread becomes resumable only after the [stream](../../internal/agent/codex.go) completes and the child exits successfully.
- [Pi CLI](../../internal/host/source_pi_cli.go) runs a separate RPC program. The [stream reader](../../internal/agent/pi_cli.go) waits for a matching acknowledgement and `agent_settled` across retries. The built-in kernel is outside this path.
- [ACP](../../internal/host/acp.go) reuses a connection. [Notifications](../../internal/host/acp_events.go), [permission decisions](../../internal/host/acp_permissions.go), [file requests](../../internal/host/acp_files.go) and [new commands](../../internal/host/acp_terminal.go) belong to a live prompt. Writes and sandboxed commands require individual native approval. The external program itself runs as the local user.

### Background tasks

A [detached service](../../internal/host/task_service.go) starts a fresh Pi worker per task. The worker receives no foreground conversation, account token, browser or shell. The host sets `KIPIVO_BACKGROUND=1` so the worker omits the browser, account web search and task proposal tools and uses only the approved provider, without fallback connections. Ordinary tasks remain read-only even when the foreground chat has write access.

The foreground [Pi tool](../../packages/agent/src/task-draft.ts) may send one `propose_task` request per turn. The [host](../../internal/host/task_draft.go) validates a closed set of date, schedule and instruction fields. The `task-draft` event is live only. A stopped or failed turn discards the suggestion. The [local parser](../../apps/desktop/src/app/task-draft.ts) can also construct a draft without a model request. Both paths lead to the same editable form and native confirmation.

A [recurring run](../../internal/host/routine_queue.go) starts with a fresh read-only worker and a checked model ID. Go passes the approved time zone, local run time and original due time for relative dates. The service advances the deadline in the claim transaction before contacting a model. Resuming an individual plan computes a new future deadline. A profile-wide stop preserves its existing deadlines and missed-run rules.

[Worktree tasks](../../internal/host/worktree.go) pin the approved commit and use a new local branch. The [worker](../../internal/host/task_worker.go) claims the task before provisioning. It reserves the folder and stores its identity before running Git. After verification it starts Pi with text writes confined to that checkout. The worker requests a host check of the branch and approved commit through the private `check_checkout` frame before tools and model requests. Go independently checks the checkout and expected file hash before publishing a write. The host saves a private path and digest for up to 128 newly created files per task so review can include ignored outputs without exposing unrelated ignored files. No grant is added to a chat. Completion moves the task to review. Canceled or failed tasks keep partial changes. Recovery never resubmits a potentially billed request. Retrying requires fresh consent and a new checkout.

## Verify the boundaries

| Question                                                                                     | Evidence                                                                                                                                                                                                                                                        |
| -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Can a user stop before first approval or close while a dialog is open?                       | [`TestStopDuringFirstApproval` and `TestCloseDuringModalApproval`](../../internal/host/workspace_state_test.go)                                                                                                                                                 |
| Does Pi send tool output to the model, recover from overflow and restore context on failure? | [Kernel tests](../../packages/agent/src/kernel.test.ts), [recovery tests](../../packages/agent/src/recovery.test.ts), [output paging tests](../../packages/agent/src/spill.test.ts) and [JIT guidance tests](../../packages/agent/src/jit-instructions.test.ts) |
| Do all four model protocols validate, persist and probe cleanly?                             | [Provider tests](../../packages/agent/src/providers.test.ts)                                                                                                                                                                                                    |
| Do foreground and background streams produce the same reply?                                 | [Transcript tests](../../internal/agent/transcript_test.go)                                                                                                                                                                                                     |
| Are two updates for the same tool shown as one step?                                         | [Turn stream tests](../../apps/desktop/src/app/turn-stream.test.ts)                                                                                                                                                                                             |
| Do process groups, task queues and history survive crashes/contention?                       | [Host crash tests](../../internal/host/crash_test.go) and [Unix process-group tests](../../internal/host/crash_unix_test.go)                                                                                                                                    |
| What happens on incomplete output, cancellation or a late callback?                          | [Codex stream tests](../../internal/agent/codex_test.go), [Pi stream tests](../../internal/agent/pi_cli_test.go), [CLI session tests](../../apps/desktop/cli_test.go) and [ACP event tests](../../internal/host/acp_events_test.go)                             |
| Do the shipped helpers work together?                                                        | [`TestPackagedService`](../../internal/host/packaged_test.go) runs a loopback model that requests `outline`, `repo_map` and `search` before returning a final answer.                                                                                           |

Run `bun run check:all` from the repository root for workspace and native checks. With a built desktop archive, `bun run cli desktop verify-bundle` exercises the extracted application without a visible window. See [limits and recovery](./architecture.md#limits-and-recovery) for current budgets and the [run identity note](../design/run-identity.md) for the cancellation protocol and its tests.
