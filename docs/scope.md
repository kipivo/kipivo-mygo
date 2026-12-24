# Architecture and scope

Kipivo MyGo 0.2.0 runs on macOS and has a Windows x64 portable preview. It adapts the local agent from [Kipivo at 5050ac5](https://github.com/kipivo/kipivo/tree/5050ac59dc92ce3a49e2f452b9b76d5c74ae66e8) in an independent checkout. Its profile, executable and release archive are separate from the Tauri app.

## Ownership

```text
React in the system WebView
    │ typed requests, streamed events, explicit terminal handles
Go + MyGo
    ├── Native picker, confirmations, project identities, sessions, credentials
    ├── Foreground session (one turn at a time)
    │   ├── Node.js 24 + Pi Agent Core over private pipes
    │   │   ├── Chat Completions, compaction and local file tools
    │   │   └── Host calls for ripgrep, Tree-sitter, isolated Chrome and line counts
    │   ├── Codex exec with scoped resume
    │   ├── Pi CLI over RPC
    │   └── ACP v1 over stdio
    ├── xterm.js ↔ up to four native PTYs
    ├── Local history, Git comparisons and one-off patch decisions
    ├── Device authorization ↔ browser + Kipivo API
    └── Detached copy of this host ↔ private task queue
        └── Separate read-only Node worker per task
```

**WebView.** The [generated client](../apps/desktop/src/bindings.gen.ts) exports the operations in [main.go](../apps/desktop/main.go). Release assets are embedded. Remote navigation and page-created windows are denied. [The window package](../internal/window/window.go) owns the window, the runtime lifecycle and the system dialogs; it is the only code that names the runtime, so another WebView can replace MyGo without touching the host, the IPC surface or the page. Its binder reflects over method signatures and accepts only the runtime's own channel type, so [the stream alias](../internal/window/mygo.go) is the one runtime type that reaches the IPC surface. The [transport probe](../apps/desktop/cmd/bridgeprobe/main.go) exercises that raw transport and stays outside the boundary. The host owns executable paths, system dialog wording and device URLs. The terminal protocol is available only to the trusted local UI. No terminal handle is part of an agent request. Treat the WebView as trusted app code and never load remote scripts into it.

**Foreground.** [Host](../internal/host/host.go) serializes mutations and checks the UI revision. The [turn manager](../internal/host/turn_manager.go) registers cancellation before external approval, owns the session during inference and seals the outcome before committing. The initial `started` event carries the host's run ID. Stop targets only that active, unsealed attempt, even when a retry shares its workspace revision. A canceled approval cannot authorize a future request. A late native answer is discarded. Opening or closing the workspace prevents new turns while the old one drains. Changing projects, chats, model sources or accounts drops previous grants and closes the worker. Changing one grant preserves the other and starts a fresh worker on the next request. Reconnection supplies only completed visible exchanges. A changed model connection receives a new ID. The app never automatically resends a failed prompt.

**Snapshots and side operations.** [Workspace](../internal/host/workspace.go) publishes read-only message lists. Patch decisions replace the affected message and proposal slices while sharing text and activity data. Git inspection captures the folder identity before starting a subprocess. The task and terminal managers recheck the original revision after consent. An account epoch change clears local conversations, grants and terminal handles before loading that account's history.

**Built-in agent.** The [Node worker](../packages/agent/src/runner.ts) owns the model SDK, context budget, compaction and file tools. It receives a minimal environment and the private model profile. Directory identity is checked before each turn. File tools check paths and replace files by rename. The native protocol uses bounded JSON lines, with separate prefixed messages for host tools. [Shared fixtures](../tests/fixtures/desktop-tools.json) check request and response framing. Only the first two tabs delimit response fields. Tabs within a tool result remain intact. Search invokes ripgrep with the pattern on stdin and validates returned files. Browser actions run in the Go host over a system Chrome with a new profile per turn. A local proxy forwards only the approved hostname, so frames, workers and WebSockets reach nothing else. Chrome resolves loopback names itself, so a loopback grant also covers loopback ports. Browsing and write permissions are independent.

**External agents.** The host checks selected executable identities and shows the executable and project in a native prompt. CLI discovery scans absolute PATH entries and macOS installation directories after a user action. The app shares selected environment fields and uses the CLI's own login and configured model. Executables run as the local user. Their restrictions depend on the selected program.

- [Codex](../internal/host/codex.go) launches one `exec --json` child per prompt. Stdin carries user text. A validated thread identifier is retained in memory only after a completed turn and clean process exit. A new grant or stopped turn drops the handle. The CLI can save separate sessions on disk.
- [Pi RPC](../internal/host/pi_cli.go) serializes prompts, correlates acknowledgements and waits for `agent_settled` across retries. Only assistant text and public tool states are forwarded. The host disables automatic extensions, MCP, context files and session persistence. A write grant explicitly loads the [project extension](../internal/host/pi-workspace.mjs). The shell tool stays disabled.
- [ACP](../internal/host/acp.go) uses the Go SDK with a trusted executable. During an active prompt, the agent can request [project file reads](../internal/host/acp_files.go). File writes, [sandboxed commands](../internal/host/acp_terminal.go) and permission requests require individual native approval. Decisions expire with the prompt. The host selects only `allow_once` or `reject_once` options. It cancels requests with missing or duplicate option IDs, no one-time approval or no one-time option matching the decision. The client supplies no MCP servers. The private profile stores the chosen program path and the host checks its identity on each launch. Private reasoning, diagnostics and mismatched sessions are ignored.

## Persistence and isolation

- [History](../internal/host/history.go) is opt-in. A guest and each verified website/user pair have separate libraries. A project key binds its canonical path and filesystem identity. Reopening requires consent. The host assigns new chat handles and disconnects saved external chats. Private files use mode `0600`, directories `0700`. The [history store](../internal/host/history_store.go) checks the observed content digest under a file lock before replacement or deletion. A stale window cannot delete a newer version. Explicit retry can merge divergent saved chats after confirmation. The [library](../internal/host/library.go) compares chats using the same detached external sources as restoration and ignores window-local handles. Visible chat text may contain user code.
- [Accounts](../internal/host/account.go) use the existing `kipivo-desktop` client and desktop origin accepted by the API. [The transport](../internal/host/device.go) restricts requests to device code issuance, token exchange, session verification and sign-out. It has no cookie jar and refuses redirects. Only a short user-facing code reaches the UI. The host checks the account before accepting the new credential. Cancellation handles a late token by requesting revocation. Startup and refresh after window focus recheck saved credentials. On an unverified cold start, local chat remains available with saved history and task views disabled. A transient refresh failure for an already verified, unchanged session preserves the workspace.
- [Tasks](../internal/host/tasks.go) use a [private store](../internal/host/task_store.go) per profile. The desktop filters the queue by account. Retrying a finished task needs fresh consent and preserves its original project, provider and goal. The [queue](../internal/host/task_queue.go) selects the earliest due task, preserving insertion order on ties. Pausing requires that no other owner have pending work. Starting again resumes queued jobs only.
- The [service](../internal/host/service.go) launches on demand in its own process session. One [worker](../internal/host/task_worker.go) per profile can outlive the app. It commits the claim before starting read-only Pi, releases the queue lock during inference and checks cancellation again before publishing an answer. On startup it resolves unfinished requests without replaying them. On idle exit it releases the service lock while holding the queue lock so concurrent enqueues can start a new worker. It installs no launch or login item.
- [Terminals](../internal/host/terminal.go) use real PTYs, per-tab native consent, random handles and bounded output queues. Shells keep their working directories across project changes. Closing a tab closes the master, signals the interactive shell and reaps it. A nonempty scratch directory is preserved. The agent never receives shell input or output.
- Account isolation in the desktop covers saved chats and task access. The same macOS account retains access to the underlying unencrypted files, provider settings, CLI accounts and shell environment.

## Git and one-time changes

[Git status](../internal/host/changes.go) uses the selected root and compares HEAD with the current working copy. It includes staged, unstaged and untracked names, with renames shown as delete/add. The app filters hidden, generated and sensitive paths and caps the list at 300 files. A text preview accepts up to 256 KiB and 3,500 lines per side. Staging, committing and browsing arbitrary revisions are outside this panel.

[Patch review](../internal/host/patch.go) accepts up to 16 fenced diffs per reply, 128 KiB and 128 hunks per patch. Each targets one existing regular project file. Renames, creation, deletion, mode changes and links are excluded. Preview computes the proposed text in memory. The decision checks the chat revision and a stamp over the project identity, path, contents and patch. After native confirmation it checks the target again and renames a temporary file in the same directory. A rejected or applied proposal cannot be replayed. File grants remain unchanged. These checks reduce unintended edits but do not provide an OS-level sandbox against concurrent local processes.

## Limits and recovery

See [the agent runtime guide](./agent-runtime.md#when-a-turn-stops) for the difference between a rejected request, an interrupted exchange and a completed turn.

Turns have a ten-minute deadline. Cooperative workers receive abort or session cancellation with a bounded grace period. The host can terminate the process group. A successful turn can retain context in its worker. Rebuilding the worker during development replaces it only between turns.

Prompts are limited to 16,000 Unicode code points including patch instructions. A turn accepts up to 2 MiB of event text, 65,536 events and 512 activity steps. Before another turn, the host checks 256 turns or an estimated 4 MiB per chat and 50 nonempty chats or an estimated 32 MiB per active project. The on-disk history limit is 64 MiB per owner. A profile queue holds up to 256 tasks with at most 80 per owner. Delete finished tasks to free space.

## Development and Rust

[Desktop targets](../apps/desktop/scripts/lib/target.mjs) map the Node process architecture to Go, Rust, executable formats and archive names. The [Go environment](../apps/desktop/scripts/lib/environment.mjs) fixes `CGO_ENABLED=0`, `GOOS=darwin` or `windows`, `GOARCH=arm64` or `amd64`, the matching CPU baseline (`GOARM64=v8.0` or `GOAMD64=v1`) and `GOTOOLCHAIN=local`. It disables per-user configuration and parent workspaces with `GOENV=off` and `GOWORK=off`. Each task has an explicit list of inherited variables and permitted path overrides.

[Go commands](../apps/desktop/scripts/lib/go.mjs) share `-trimpath` and `-buildvcs=false`. Only the binding generator keeps source paths so MyGo can recover parameter names and comments. Live development links the Vite port into the host. The release planner fixes the entry point, symbol stripping, MyGo production setting and [public sign-in origin](../apps/desktop/scripts/lib/release-site.mjs). The build reads only `APP_URL` from the root `.env` when the shell does not supply it. It passes the validated HTTPS origin to the Go linker without exporting the file's other settings. The two read-only exceptions are `gofmt` from the selected Go installation and the import boundary test's nested `go list`, which inherits the parent's isolated environment.

Run `pnpm prepare:host` once, then `pnpm dev:host` for Go-only edits. The preflight checks that the embedded UI, worker and helpers are readable, nonempty regular files and that the helpers are executable. Use `pnpm --filter desktop build:web` to refresh the embedded UI or `pnpm dev:desktop` for Fast Refresh. A direct `go run .` still uses the machine's Go settings.

Both `pnpm dev:desktop` and `pnpm build:desktop` build `kipivo-core` for the selected Rust target. [The helper task](../apps/desktop/scripts/core.mjs) reads the executable from Cargo's compiler artifact messages, including when a custom target directory is configured. It checks architecture and version before replacing the cached helper. Cargo tasks look in `$CARGO_HOME/bin` (by default `~/.cargo/bin`) before searching the remaining `PATH`.

## Desktop releases

[CI](../.github/workflows/ci.yml) checks branch pushes and pull requests without creating desktop archives. For desktop, native, agent or shared build changes, it also compiles the Windows host without keeping an executable and runs the Windows profile, lock, terminal and Rust tests. A manual CI run includes those checks.

Use [Release](../.github/workflows/release.yml) to build a desktop package. Manual runs upload the verified ZIP and manifest as a workflow artifact by default. Pushing a `v*` tag also publishes those same files to GitHub Releases. Only the publishing job has write permission. The default release runner is `windows-2025`. Select `macos-15` in a manual run for Apple silicon. Local builds follow the current machine. Windows produces an unsigned portable ZIP containing `Kipivo MyGo/Kipivo MyGo.exe`, `Helpers/*.exe` and `Resources/`. The verifier checks x64 PE headers, the host GUI subsystem, versions and file hashes. The background test exercises the released executable without opening WebView2. Full window smoke tests run locally on macOS.

Windows uses a protected profile ACL, file locks and ConPTY for user-approved `cmd.exe` sessions. Only native executable files are discovered for CLI integration. The host disables ACP terminals because the Seatbelt helper requires macOS. Headless browser automation is unavailable on Windows.

The [release catalog](../apps/desktop/scripts/release.json) pins the macOS build number, Node and ripgrep versions and per-target SHA-256 values. When updating a tool, update its hashes together using the Node distribution’s `SHASUMS256.txt` or ripgrep release asset digests. Keep the Node version aligned with `mise.toml`. Download records for other platforms do not enable desktop builds there.

The [release resolver](../apps/desktop/scripts/lib/release.mjs) reads the application version from [package.json](../apps/desktop/package.json) and the local Rust helper version from [Cargo.toml](../crates/core/Cargo.toml). Development and release commands link the application version into Go. Direct Go builds use `0.0.0-dev`. Increment the build number when publishing a new build. The verifier checks both macOS version fields against these inputs.

[Runtime preparation](../apps/desktop/scripts/runtime.mjs) stages all three helpers and their license files together. Release builds use an [isolated Go package directory](../apps/desktop/scripts/lib/release-inputs.mjs) with links to the Go sources and module files on macOS and private copies on Windows. Each release builds its own WebView, Pi worker and runtime. The shared download cache contains checksum-verified archives.

The [release manifest](../apps/desktop/scripts/lib/release-manifest.mjs) is generated beside the ZIP. It records the target triple, version, build number, byte sizes and SHA-256 of the ZIP, host, worker and three helpers. Download hashes identify upstream archives. Helper hashes cover the final binaries after platform-specific processing. The verifier checks the ZIP before extraction and the extracted files before execution. A matching pair detects stale or damaged artifacts. Authenticity still depends on the distribution channel and signing.

[Publication](../apps/desktop/scripts/lib/publish.mjs) installs the app, ZIP and matching manifest together after verifying the staged app and the extracted ZIP. It reserves a backup directory on the same filesystem and restores prior outputs if a rename fails. A forced termination can leave a `.publishing` directory under `dist` or `.cache`. Subsequent publishers stop to preserve that backup. Inspect the existing outputs and restore any missing previous files before removing an interrupted reservation.

Vite serves the UI on loopback only in development. Fast Refresh retains React state when possible. The agent watcher publishes a complete module by rename. Go verifies the worker artifact before the next prompt. A failed rebuild leaves the previous module available. The signed bundle ignores the Vite startup URL.

Bundled ripgrep is a prebuilt Rust tool, and [kipivo-core](../crates/core/src/main.rs) is a bundled Rust helper binary (`Contents/Helpers/kipivo-core`) providing two OS/AST capabilities over subprocess boundaries without CGo: a macOS Seatbelt command sandbox (`exec`, used by ACP `terminal/create`) and Tree-sitter code structure tools (`outline` and `map`, exposed to the built-in agent). The browser needs no bundled binary. Line-change summaries use a bounded Go longest-common-subsequence counter; files over 1,200 lines per side or beyond the worker text budget are reported without counts. Run `pnpm test:rust` for the Rust workspace test suite.

On this Apple M5 Pro, [the benchmark](../apps/desktop/scripts/bench-host.mjs) measured a **661 ms median** across nine warm edits and links for 0.2.0 with Go 1.27.3 under the unified `-trimpath -buildvcs=false` and `CGO_ENABLED=0` flags. The title changes through a Go build overlay and the full UI stays embedded. The timing excludes UI builds, startup and packaging. Earlier runs without `-trimpath`/`-buildvcs=false` measured 774 ms on 0.2.0 and 613 ms on 0.1.0. Ambient load varies between runs.

## Coverage of the Tauri command groups

The [Tauri registry](https://github.com/kipivo/kipivo/blob/5050ac59dc92ce3a49e2f452b9b76d5c74ae66e8/apps/desktop/src-tauri/src/main.rs#L38) and [IPC contract](https://github.com/kipivo/kipivo/blob/5050ac59dc92ce3a49e2f452b9b76d5c74ae66e8/apps/desktop/contracts/ipc.json) contain 28 commands. This mapping describes behavior. The Go host has its own typed interface.

| Original commands                                                                       | MyGo 0.2.0                                                                                                                                             |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `new_chat`, `choose_folder`, `request_chat_access`, `selected_project`                  | Native selection, project identity and per-chat permissions.                                                                                           |
| `provider_settings`, `start_agent`, `write_agent`, `stop_reply`                         | Scoped worker and CLI adapters, event stream and cancellation.                                                                                         |
| `device_preferences`, `model_preference`, `open_settings`, `control_settings`           | Theme and locale preferences, settings inside the same window, current model held in memory.                                                           |
| `load_token`, `save_token`, `confirm_token_save`, `delete_token`                        | Device login, native credential handling, reload, sign-out and revocation.                                                                             |
| `model_catalog`                                                                         | Saved built-in profiles, installed Codex and Pi defaults and a selected ACP executable. No complete CLI model catalog, reasoning presets or favorites. |
| `reopen_project`, `inspect_project`, `approve_patch`                                    | Recent projects, working-tree comparisons and reviewed one-time edits.                                                                                 |
| `load_library`, `save_library`                                                          | Opt-in history with account separation and conflict detection.                                                                                         |
| `background_tasks`                                                                      | Read-only local tasks, scheduling, results, cancellation and service controls.                                                                         |
| `open_terminal`, `read_terminal`, `write_terminal`, `resize_terminal`, `close_terminal` | Independent PTY tabs and xterm.js.                                                                                                                     |

Link, Relay, bots, remote control, cloud sync, native GPUI views, unrestricted agent shell mode, attachments, a foreground workflow queue, automatic updates and Linux bundles remain outside this preview.

## Verification

[Native WebView tests](../apps/desktop/workbench_e2e_test.go) exercise actual controls, local Git, patch edits, PTY output, background jobs and account transitions. Test-only pickers and consent callbacks use disposable directories. [Optional integration tests](../README.md#develop) cover installed CLI processes with local model fixtures and this monorepo's Kipivo API with an isolated PGlite database.

The [bundle verifier](../apps/desktop/scripts/lib/bundle-verify.mjs) checks the signed staged app and the app extracted from the archive. It requires a single app in the archive, an exact contents list, readable nonempty files, executable helpers and host, pinned helper versions and matching architectures, the Go version, module, entry point and exact release settings, stripped host symbols, and Node-API exports. During packaging, the verifier compares the embedded sign-in origin in both copies against the build input. The host's `--verify-production` command checks the actual MyGo mode with its environment override removed, rejects a linked development port, and reports the app version before opening any window or reading a profile.

The release workflow uploads only the ZIP and manifest paths returned by verification. [The packaged service test](../internal/host/packaged_test.go) launches the extracted executable in a disposable home with a local model endpoint. The extracted host runs the queued task, requests a file outline, repository map and search, then saves the final answer. This runs without a window. [Smoke verification](../apps/desktop/scripts/smoke.mjs) also checks that the signed app opens a visible WebView on an unlocked Mac. The remaining Go and WebView integration suites compile a test host from the checkout and use helpers from the extracted app. Tests use disposable accounts and model fixtures.
