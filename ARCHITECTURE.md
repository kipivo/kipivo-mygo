# Architecture

Kipivo MyGo is a full-stack monorepo combining the web/API/relay services with an independent desktop application powered by a Go host, a replaceable MyGo WebView layer, a standalone Bun 1.5 AOT-compiled `kipivo-agent` worker, and a single bundled Rust helper (`kipivo-core`).

## Service runtimes

The API, web app and documentation app use Nitro's Bun preset. Bun runs Vite for local development and production builds. The relay is a standalone Bun bundle using Bun's WebSocket compatibility layer. The service images build and run on the pinned Bun release. Node.js 24 remains a development dependency for workspace automation, Vitest, Playwright and desktop tooling.

The API image includes a separate Bun migration bundle and its SQL files. Run it as a [pre-deploy step](./docs/services/database-and-api.md#railway-deployments) against the selected database. API startup checks connectivity without changing the schema.

## Workspace Units

| Unit                | Role                                                                                  | Allowed internal dependencies                                                                                               |
| ------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `apps/cli`          | Go CLI, inline TUI, and foreground task worker                                        | `internal/host`, `internal/agent`                                                                                           |
| `apps/api`          | Hono + Nitro + oRPC (RPC + OpenAPI REST/spec) API and Better Auth server              | `@kipivo/auth/server`, `@kipivo/auth/proxy`, `@kipivo/contract/api`, `@kipivo/db`, `@kipivo/rpc/server`                     |
| `apps/web`          | TanStack Start web app and account views                                              | `@kipivo/auth/client`, `@kipivo/auth/proxy`, `@kipivo/contract/api`, `@kipivo/i18n/web`, `@kipivo/rpc/client`, `@kipivo/ui` |
| `apps/docs`         | TanStack Start + Fumadocs MDX public documentation site                               | None                                                                                                                        |
| `apps/relay`        | WebSocket relay service                                                               | `@kipivo/protocol`                                                                                                          |
| `apps/desktop`      | MyGo desktop entry, React WebView and desktop packaging                               | `@kipivo/agent/worker` in the desktop build only                                                                            |
| `internal/`         | Go packages for the window, native tray UI, host, diff, agent events and browser      | Shared by `apps/desktop` and `apps/cli` under root `go.mod`. Only desktop imports the window and tray UI packages.          |
| `packages/agent`    | Built-in Pi agent worker, model profiles, context and project tools                   | None                                                                                                                        |
| `packages/auth`     | Better Auth server/client/proxy adapters                                              | `@kipivo/db`                                                                                                                |
| `packages/contract` | Shared oRPC API contract                                                              | None                                                                                                                        |
| `packages/db`       | Drizzle schema, migrations, and PGlite test harness                                   | None                                                                                                                        |
| `packages/i18n`     | Web catalogs, request locales and browser preference helpers                          | None                                                                                                                        |
| `packages/protocol` | Shared Zod schemas for relay and task payloads                                        | None                                                                                                                        |
| `packages/rpc`      | Typed RPC client, server procedures, Fetch handlers and OpenAPI generation            | `@kipivo/auth/server`, `@kipivo/contract/api`, `@kipivo/db`, `@kipivo/protocol/relay`                                       |
| `packages/tsconfig` | Shared strict TypeScript compiler presets                                             | None                                                                                                                        |
| `packages/ui`       | Shared Voidmix UI components and theme tokens                                         | None                                                                                                                        |
| `crates/core`       | Bundled Rust helper for Git status/summary/HEAD reads, macOS Seatbelt and Tree-sitter | Standalone Rust binary invoked by `apps/desktop` over subprocess boundary                                                   |
| `tests/fixtures/`   | Shared test data for desktop tool messages and sensitive-path exclusions              | Verified by automated tests across Go, Rust, and TypeScript                                                                 |

## RPC boundary

[`@kipivo/contract/api`](./packages/contract/src/api.ts) defines the shared schemas and client type. [`@kipivo/rpc/client`](./packages/rpc/src/client.ts) imports that type only. It sends same-origin browser requests to `/api/rpc` by default. Web views keep their own translations and recovery UI.

[`@kipivo/rpc/server`](./packages/rpc/src/server.ts) implements the contract once for RPC and OpenAPI REST. The [API app](./apps/api/src/app.ts) owns Hono routing, origin checks, trusted peers and service configuration. It creates handlers once per API instance and passes each request through the same middleware. Each dispatch gets its own headers and outgoing cookie list. Only the server entry can reach the procedure implementations, database and ticket signing credentials.

## Desktop Host Layering (`apps/desktop`)

```text
React WebView UI (apps/desktop/src/)
    │ typed MyGo IPC bindings (apps/desktop/src/bindings.gen.ts)
internal/window (replaceable window/runtime/dialog interface; sole importer of egoist/mygo)
    │
internal/host (Go control plane: permissions, sessions, PTYs, diff/patch, device auth, ACP, tasks)
    ├── internal/agent (CLI frames, public events and bounded replies)
    ├── internal/diff (pure bit-parallel LCS line counts and unified diff generation)
    ├── internal/browser (chromedp + single-host allowlist proxy + ephemeral Chrome profiles)
    ├── Contents/Helpers/kipivo-agent (Bun 1.5 AOT standalone Pi Agent Core over framed stdio)
    ├── Contents/Helpers/rg (ripgrep search)
    └── Contents/Helpers/kipivo-core (Rust: Git reads + Seatbelt sandbox + Tree-sitter)
```

## WebView state

The [workspace controller](./apps/desktop/src/app/controller.ts) owns drafts, selection and navigation. It composes three lifetimes.

- [Preferences](./apps/desktop/src/app/use-preferences.ts) belong to the local window profile. The [desktop dictionaries](./apps/desktop/src/i18n/index.ts) and [Go dialogs](./apps/desktop/dialogs.go) receive the same language. Web requests use the independent `@kipivo/i18n` package.
- [Session state](./apps/desktop/src/app/use-desktop-session.ts) serializes mutations, polls device login and reopens stale workspaces. A new account epoch clears drafts, searches and terminals.
- [Live turns](./apps/desktop/src/app/use-turn.ts) own one channel per submission. The [stream](./apps/desktop/src/app/turn-stream.ts) filters run IDs and updates pending text and steps. Switching accounts or chats closes the channel.

## Desktop ownership

The [agent runtime guide](./docs/desktop/agent-runtime.md) traces a complete tool call and explains which state survives cancellation, a worker restart or a new chat. The [run identity design note](./docs/design/run-identity.md) explains why retries at the same workspace revision have different cancellation targets.

The [IPC facade](./apps/desktop/main.go) delegates to [Host](./internal/host/host.go). The host owns the selected agent, permissions and process lifetime. Both foreground turns and detached tasks use [`internal/agent`](./internal/agent/) to assemble replies. The [built-in worker](./packages/agent/src/kernel.ts) runs the model loop (supporting OpenAI Chat Completions, OpenAI Responses, Anthropic Messages and Google Gemini, with ordered in-process provider fallback chains) together with [outbound secret masking and streaming placeholder restoration](./packages/agent/src/masking.ts), [request recovery](./packages/agent/src/recovery.ts), [session output paging](./packages/agent/src/spill.ts), [batch read/search tools](./packages/agent/src/tools.ts) and [JIT subdirectory `AGENTS.md` loading](./packages/agent/src/jit-instructions.ts). The [desktop agent compiler](./apps/desktop/scripts/agent.mjs) resolves `@kipivo/agent/worker` and compiles it with the pinned Bun 1.5 toolchain (`--compile --aot --trim`) into a standalone `kipivo-agent` executable launched directly by Go.

| Component                                                 | Owns                                                                                                                         |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| [Host](./internal/host/host.go)                           | Workspace locking, session invalidation and revision publication                                                             |
| [Projects](./internal/host/workspace_projects.go)         | Directory selection, reopening and identity checks after confirmation                                                        |
| [Grants](./internal/host/workspace_grants.go)             | Source-specific access rules, native consent and permission updates                                                          |
| [Workspace](./internal/host/workspace.go)                 | Project identity, revisions, published snapshots and grants                                                                  |
| [Agent sources](./internal/host/sources.go)               | Source selection, provider lookup and per-agent launch and approval policy                                                   |
| [Source settings](./internal/host/settings_sources.go)    | Program selection, conversation detachment and provider edits                                                                |
| [Agent transcript](./internal/agent/transcript.go)        | Event limits, assistant text, merged tool steps and token usage                                                              |
| [Turn](./internal/host/turn.go)                           | Prompt validation, job capture, streamed replies and single result commit                                                    |
| [Turn manager](./internal/host/turn_manager.go)           | Run IDs, cancellation, program approval and the reusable session                                                             |
| [Account store](./internal/host/account_store.go)         | Per-issuer token files and locked compare-and-replace                                                                        |
| [Device account](./internal/host/account.go)              | Login flow, session token, account identity and epoch                                                                        |
| [User settings](./internal/host/settings.go)              | Local `settings.json`, portable preference sync, shell choice and data summary                                               |
| [Conversation](./internal/host/workspace_conversation.go) | Chat selection, draft lifetime, turn order and memory budgets                                                                |
| [History](./internal/host/history.go)                     | Per-window opt-in, retry, confirmation and conflict state                                                                    |
| [Library](./internal/host/history_library.go)             | Saved projects, recent list, chat restoration and merge identity                                                             |
| [History store](./internal/host/history_store.go)         | Account-specific files, locking and version checks on replacement or deletion                                                |
| [Task service](./internal/host/tasks.go)                  | Account snapshot, task approval, revision checks and owner-specific responses                                                |
| [Task queue](./internal/host/task_queue.go)               | Scheduling order, owner limits, transitions and result precedence                                                            |
| [Task store](./internal/host/task_store.go)               | Queue transactions, process locks and individual answer files                                                                |
| [Worktree tasks](./internal/host/worktree.go)             | Host-created Git worktrees bound to background tasks, pinned identity and clean-only removal                                 |
| [Routine schedules](./internal/host/routine_schedule.go)  | Calendar rules, IANA wall time, elapsed intervals and preview dates                                                          |
| [Routine queue](./internal/host/routine_queue.go)         | Durable trigger advancement, overlap policy, bounded run history, task notifications and account isolation                   |
| [Task drafts](./internal/host/task_draft.go)              | Live, unprivileged suggestions from foreground Pi, validated before reaching the editor                                      |
| [Task worker](./internal/host/task_worker.go)             | Exclusive service lifetime, task claims, cancellation polling and execution                                                  |
| [Terminal manager](./internal/host/terminal.go)           | Terminal handles, PTYs and process cleanup                                                                                   |
| [Changes](./internal/host/changes.go)                     | Working-copy reads, bounded preview limits and patch review                                                                  |
| [Diff engine](./internal/diff/diff.go)                    | Pure bit-parallel LCS line counts and unified diff formatting                                                                |
| [Git reader](./crates/core/src/git.rs)                    | Repository root verification, read-only branch/HEAD/worktree summary, filtered status, HEAD blobs and bounded commit history |
| [Native tools](./internal/host/tools.go)                  | Per-turn browser, ripgrep, structure and bounded web-search requests from Pi                                                 |

`Host.change` serializes foreground edits. Switching conversations drops the session and all grants. Changing permissions invalidates the worker and its executable approval while keeping the new grants. A canceled picker or an edit to an unrelated program leaves the active session intact. [Session scope tests](./internal/host/workspace_scope_test.go) cover these transitions. Each successful edit publishes one revision.

[Routines](./internal/host/routines.go) and templates belong to one local account. The same task editor accepts a sentence, a reusable instruction or a foreground Pi suggestion. The [proposal tool](./packages/agent/src/task-draft.ts) has no scheduling authority. Go checks the revision, account, project identity, provider and plan version around native confirmation. A routine never carries a worktree grant. Each tick advances its deadline and claims one read-only run in the same private queue transaction. [Notifications](./apps/desktop/src/features/workbench/task-library.tsx) use per-run read markers. There is no second store of task contents.

[Isolated tasks](./internal/host/worktree.go) require explicit native consent for a generated local branch, a pinned starting commit and permission to edit text in one new folder. The private queue keeps the source identity and the reserved checkout at `../.kipivo-mygo-worktrees/<project>/<task-id>`. The Go host runs bounded `git worktree add`, `move` and non-forced `remove` operations. The worker checks the approved profile ID before provisioning and disables fallback providers for all background work. Only the isolated Pi worker receives a write grant for that checkout. The [task review endpoints](./internal/host/worktree_review.go) recheck owner, revision, source, checkout identity and changed paths independently of the foreground view. The WebView receives a task ID, branch and commit, never the absolute checkout path. [Cleanup](./internal/host/worktree_cleanup.go) requires a separate system prompt, moves the verified checkout to a private sibling and checks it again before sending it to the system trash. Git unregisters the absent staging path. The branch and answer are preserved. Tasks with attached checkouts cannot be deleted individually or in bulk.

The read-only `kipivo-core git-task --root <project>` returns the full local HEAD commit ID after checking checkout configuration. At startup `--base <full-oid>` checks the approved commit directly, even if the source HEAD is now unborn. With `<checkout> <task-id>` it verifies a linked working tree, its source, Git metadata and task branch. Adding `--clean` also detects uncommitted, untracked, ignored or unreadable files and index flags that could hide local edits. No filtered UI listing can authorize removal. With `--outputs`, the helper accepts up to 128 NUL-delimited relative paths on stdin and returns only the ignored subset. The [host](./internal/host/worktree_outputs.go) supplies names of task-created files from its private queue and compares their saved SHA-256 digests before previewing ignored content.

The host checks the workspace revision and reserves a fresh run ID before requesting consent. It sends `started` and all subsequent updates as [`TurnEvent`](./internal/host/turn_events.go) values with the same `runId`. The [WebView stream](./apps/desktop/src/app/turn-stream.ts) scopes Stop and its acknowledgement to that submission. The host keeps run IDs out of saved exchanges. Execution runs outside the workspace mutex and commits once. Workspace changes reject competing mutations. Task lists and Git reads remain available during inference. Git reads discard results if the workspace revision or directory identity changes. New tasks and shells recheck their revision after native consent. The bridge can encode an earlier snapshot while the next revision is being prepared, so edits use copy-on-write for published proposals.

The Changes panel uses `kipivo-core` subprocesses to read repository summary (`git-summary --root <dir>`), list changed files (`git-status --root <dir>`), inspect one file per selection, load recent local commits (`git-log --root <dir>`) and expand one selected commit (`git-commit --root <dir> <short-id>`). The Rust helper uses vendored libgit2 without SSH or HTTPS support. It never contacts remotes or updates the index. `git-summary` reports branch/detached/unborn state, linked-worktree detection, short HEAD OID and local ahead/behind counts from local refs. `git-status --root <dir>` emits up to 300 NUL-terminated records of the form `XY path`. `git-log --root <dir>` emits at most 40 sanitized subject, author and timestamp records. `git-commit` accepts only a 12-character ID from that bounded history and emits at most 200 sanitized changed paths with a one-character status. A final empty record signals more entries for status. Go remembers only changed paths for the current workspace revision and clears them on a revision change or reset.

For large worktrees the [parallel reader](./crates/core/src/git/parallel.rs) may divide the scan among three threads. It derives names from HEAD, the index and the working directory so that removed directories and index-only paths remain visible. If one directory contains most tracked files, the reader can divide it by its immediate children. It merges the ordered results before applying the page limit. It falls back to a single scan for conflicts, ambiguous partitions or a detected change to the index or HEAD tree.

A direct preview with no page yet first loads the same bounded list. After the host validates membership, `git-inspect --root <dir> <relative-file>` rechecks status for that exact path and returns `worktree` or `deleted`, a NUL and the bounded HEAD text. The host validates the reply, reads the current file under a pinned directory when needed and generates the unified diff. The WebView cannot request an arbitrary revision or blob. Patch approval and writes remain in Go.

The foreground job captures only the executable selected for that turn. The same driver supplies its identity check, consent prompt and session factory. Replacing a program detaches its conversations. Replacing the active program selects a new draft, triggering the same cleanup as a chat switch. Detached tasks use built-in model profiles and fresh Pi workers. Ordinary tasks run read-only. Neither task mode inherits foreground tools, browser access or credentials for account web search.

The [line worker](./internal/host/source_line_worker.go) serializes prompts, tool results and aborts for the bundled worker and Pi CLI. It joins each cancellation watcher before the next prompt. The [Pi CLI reader](./internal/agent/pi_cli.go) requires both a matching acknowledgement and settlement. The process owns the scanner, so a completed prompt leaves later frames available to its successor.

The [Codex session](./internal/host/source_codex.go) launches one process per prompt. Its [stream reader](./internal/agent/codex.go) validates the thread ID, forwards completed assistant messages and tracks tool activity. The session keeps the ID for reuse only after a complete reply, a clean end of the stream and a successful process exit.

Each [ACP connection](./internal/host/acp.go) can serve several prompts. The host serializes [notifications](./internal/host/acp_events.go) with prompt teardown so that a delivery failure takes precedence over the resulting process exit. Codex, Pi CLI and ACP assign [public step numbers](./internal/agent/event.go) in order of first appearance within each prompt. Each adapter validates its own tool IDs and keeps them out of the UI.

The host binds each [ACP approval](./internal/host/acp_permissions.go), [file request](./internal/host/acp_files.go) and new [terminal command](./internal/host/acp_terminal.go) to the active prompt. Session shutdown closes its sandboxed commands independently of the workbench PTYs. A page reload or close invalidates an in-flight device login even if the issuer has yet to return a code.

The [tool frame examples](./tests/fixtures/desktop-tools.json) run through both Go and TypeScript tests. The [packaged service test](./internal/host/packaged_test.go) exercises the signed executable and its own `kipivo-agent`, ripgrep and Rust helpers against disposable fixtures.

The [desktop release resolver](./apps/desktop/scripts/lib/release.mjs) supplies download pins, helper versions and output names for development, packaging and verification. The [build](./apps/desktop/scripts/bundle.mjs) generates a separate [release manifest](./apps/desktop/scripts/lib/release-manifest.mjs) from the signed app and ZIP. CI uploads the two verified files. See [desktop releases](./docs/desktop/releases.md#desktop-releases) for ownership and upgrade steps.

## Key Invariants

1. **No cross-app imports**: applications in `apps/*` never import one another.
2. **Browser/server separation**: `apps/desktop/src/**` and browser modules in `apps/web` / `packages/*` cannot import Node built-ins, server adapters, or `@kipivo/agent`.
3. **No Tauri dependency**: `@tauri-apps/*` imports are forbidden across the entire workspace.
4. **Window runtime isolation**: only `internal/window` imports `github.com/egoist/mygo` for desktop runtime/windowing, and `internal/ui` imports only `github.com/egoist/mygo/ui` and `github.com/egoist/mygo/style` for pure native Go UI views without importing `internal/host`, `os`, `syscall`, or `net` (enforced by `apps/desktop/window_boundary_test.go`).
5. **Process boundary between Go and Rust**: Go invokes `kipivo-core` as an independent executable via `os/exec` with no CGo linkage.
6. **Pure Go package isolation**: The [Go boundary test](./apps/desktop/window_boundary_test.go) keeps third-party, host, process, and network imports out of `internal/agent` and `internal/diff`. The host supplies streams and files and handles their effects.
7. **Consistent sensitive-path exclusions**: `tests/fixtures/sensitive-paths.json` is enforced and cross-checked across `crates/core`, `internal/host`, and `packages/agent`.
8. **Acyclic & layered internal modules**: [scripts/architecture-checks/run.mjs](./scripts/architecture-checks/run.mjs) rejects intra-package circular imports and enforces fine-grained directory layering (for example, `packages/agent/src/config.ts` stays SDK-free, pure agent helpers cannot import `kernel.ts`/`runner.ts`/`tools.ts`, and `apps/desktop/src/shared/` cannot import upward from `features/` or `app/`).

See [docs/adr/README.md](./docs/adr/README.md) for numbered Architecture Decision Records (ADRs) and rejected alternatives, [docs/desktop/architecture.md](./docs/desktop/architecture.md) for detailed desktop threat model, persistence and limits, [docs/desktop/releases.md](./docs/desktop/releases.md) for builds and verification, and [docs/services/database-and-api.md](./docs/services/database-and-api.md) for PostgreSQL, authentication and OpenAPI setup.

## Desktop platforms

The supported desktop targets are macOS arm64/x64 and Windows x64. The [Go terminal client](./docs/cli.md#run-on-linux) also runs on Linux arm64/x64 with glibc 2.34 or later, without a window system. Linux services and CI run independently of desktop packaging.

### Terminal client

`apps/cli` is a second in-process consumer of `internal/host`. Cobra handles arguments, pipes and structured output. The inline Bubble Tea view accepts the same operations and receives a stream of events and immutable state snapshots. The terminal links neither `internal/window` nor `internal/ui`. The desktop and terminal share one Go schedule parser, model store format, bounded Git reader, task queue, confirmation protocol and patch conflict checks.

The production terminal uses the guest queue and model connections in the MyGo desktop profile on macOS and Windows, and a separate CLI profile on Linux. It never opens account sessions or persists conversations. The Pi worker receives a terminal capability flag that removes browser and account search tools. Background jobs follow their original read-only or explicitly approved worktree policy. An interactive terminal can authorize edits and scheduled model use. Non-interactive clients cannot answer permission prompts.

Each foreground request supplies the worker with a new Host tool context and undo batch. Reusing a Pi conversation preserves model context across turns. The worker checks the selected connection and ordered fallbacks against the private profile before model requests, retries, summaries and tools. A mismatch detaches that source and revokes its grants under the Host revision lock.

Only explicit execution requests may wake a dormant terminal worker. Browsing the queue, reading notifications and previewing a template leave it stopped. A one-time task carries its calendar zone or UTC offset through preview, confirmation and execution. A retry presents the original task ID and saved instruction for fresh consent. Linux packaging checks the versioned glibc imports of the relocated CLI and each helper against the 2.34 baseline.

`kipivo serve` holds the same worker lock as the on-demand detached process. It keeps the queue available while idle, exposes no network listener and installs no system service. Helpers are resolved next to the executable. Terminal builds use the separate Linux tool pins in `terminalTargets` and never invoke the desktop target resolver on Linux. See [ADR-0002](./docs/adr/0002-git-read-write-split-and-worktree-tasks.md) for the process boundary.

[Desktop release metadata](apps/desktop/scripts/lib/release.mjs) defines both the macOS app layout and the portable Windows x64 directory. Build, manifest and extraction checks consume the same layout. The Go host resolves helpers next to the installed application. Platform files own process control, private file checks, locking and terminal transport. Windows uses WebView2 and ConPTY. The host only advertises ACP terminal execution where the native sandbox is available. See [desktop releases](docs/desktop/releases.md#desktop-releases).
