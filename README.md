# Kipivo MyGo

Kipivo MyGo is a full-stack monorepo pairing the Go/MyGo desktop assistant with the Kipivo web app, API server, WebSocket relay, and shared packages.

Browse the [documentation](docs/README.md) or [follow a desktop agent turn](docs/desktop/agent-runtime.md) from the WebView through Go, Pi and the Rust helper.

## Client platforms

The desktop app supports macOS and Windows x64. The [Go CLI and interactive terminal](docs/cli.md) run on macOS (ARM64 and x64), Windows x64 and Linux (ARM64 and x64 with glibc 2.34 or later). Linux is terminal-only. Keep `Helpers` beside the executable. Run `kipivo` for an interactive session or `kipivo -p "Summarize this folder"` for one answer.

Run `kipivo` in a project folder and type `/connect` to add a model. The default mode is read-only. Use `/mode review` to approve individual edits, or pipe a diff into `kipivo -p "Review these changes"`. Try `kipivo schedule --dry-run --zone UTC "Every Monday at 9 am summarize progress"` to preview a recurring task without running it.

For development use `bun run dev:cli`. Run `bun run cli terminal test` for isolated command and pseudo-terminal checks. Build a verified archive with `bun run build:cli`.

## Workspace layout

| Path                                                        | Role                                                                                                                  |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| [`apps/cli`](apps/cli/)                                     | Go command line and inline TUI using the local host                                                                   |
| `apps/desktop`                                              | MyGo desktop entry (`main.go`), React WebView (`src/`) and desktop builds (`scripts/`)                                |
| [`packages/agent`](packages/agent/)                         | Bun AOT worker for Pi, model profiles, context and project tools                                                      |
| [`internal/agent`](internal/agent/)                         | Go event handling and reply assembly shared by foreground chats and background tasks                                  |
| `internal/{window,ui,host,diff,browser}`                    | Root Go module packages for windowing, native tray UI, desktop host, pure Go diff engine, and isolated Chrome browser |
| `apps/web`                                                  | TanStack Start web application and account views                                                                      |
| `apps/api`                                                  | Hono + Nitro + oRPC API server and Better Auth backend                                                                |
| `apps/docs`                                                 | TanStack Start + Fumadocs MDX documentation site                                                                      |
| `apps/relay`                                                | WebSocket relay server                                                                                                |
| `packages/{auth,contract,db,i18n,protocol,rpc,tsconfig,ui}` | Shared TypeScript packages for web, API, and relay                                                                    |
| `crates/core`                                               | Bundled Rust helper (`kipivo-core`) for read-only Git, macOS Seatbelt and Tree-sitter                                 |
| `tests/fixtures/`                                           | Shared test data for desktop tool messages and sensitive-path exclusions                                              |

## Start here (desktop)

Regular branch pushes and pull requests run [CI](.github/workflows/ci.yml) without packaging a desktop app or allocating macOS runners by default (enable `macos` in a manual CI run if needed). For a preview, open **Actions → Release → Run workflow**. The [release workflow](.github/workflows/release.yml) defaults to an unsigned **Windows x64** portable ZIP. Extract the artifact, then extract the versioned ZIP and run **Kipivo MyGo.exe** alongside its Helpers and Resources folders. Use Windows 11 with WebView2. Interactive terminals run `cmd.exe` with AutoRun disabled. ACP sandbox commands and isolated browser automation are unavailable in this preview. Choose `macos-15` or `all` for a manual macOS run.

Pushing a `v*` tag builds and publishes both the verified Windows x64 and macOS arm64 ZIP archives and their `.release.json` manifests to GitHub Releases. Manual runs never publish a release.

Local builds use the host platform. On macOS, follow these steps.

1. Extract `apps/desktop/dist/Kipivo-MyGo-0.2.0-macOS-arm64.zip` and open **Kipivo MyGo.app**. This local preview targets macOS 14 or later and has been tested on Apple silicon. It is ad hoc signed. Public distribution still needs Developer ID signing and notarization.
2. Choose **Open project** (⌘O) and select the repository root. Use a trusted project folder away from private configuration directories.
3. Choose **Add model**, select an API protocol (**OpenAI Chat Completions**, **OpenAI Responses**, **Anthropic Messages**, or **Google Gemini**), and enter the model ID, base URL, context window, optional reasoning effort and API key (loopback servers may omit a key). Use **Test connection** to verify reachability. Alternatively, open **Settings → Local tools** and choose an installed agent.
4. Ask for an explanation of a file. Expand the activity list to see the tools used. The built-in agent can list and read files (with automatic on-demand subdirectory `AGENTS.md` guidance), paginate large tool outputs via `read_output`, search with ripgrep, outline a file and map project symbols. Approve write access or a single browser hostname when needed. Browser actions need local Chrome or Chromium and get a separate temporary profile per turn.
5. Use ⌘N for a new chat, ⌘K to search chat titles, ⌘, for settings, Enter to send, Shift+Enter for a newline and Escape to stop a reply. Stopping leaves completed file changes in place.

The desktop runs locally without signing in. It has its own application ID and profile. It can run alongside the Tauri version and does not import its credentials or conversations.

## Use the workspace

- **History** is off by default. Enable it in the sidebar to save visible chats by account and project. Reopen a recent project and select a saved chat to continue. Grants always start fresh. Restored external conversations remain readable and disconnected. Disabling history deletes the saved copy for this owner after confirmation. On a conflict, select **Retry** to review combining the two copies.
- **Changes** shows the first 300 eligible files from Git status. The bundled Rust helper reads the local repository without a system Git installation. Switch between the diff, HEAD and the working copy. Staged, unstaged and untracked files are included. The comparison uses the complete working copy, so index-only differences may cancel out. Pick the repository root. Hidden paths, links, binary files and large files have limited or no previews.
- **Request a patch** is available in read-only chats with a built-in model, Codex or Pi. Ask for one fenced unified diff per existing text file. Review it, edit and refresh the preview, reject it or choose **Apply once…**. The native confirmation shows the exact path. If the file changed, review it again. This leaves the chat read-only. A broad write grant permits edits without individual approval.
- **Terminal** (Ctrl + backtick) opens a real interactive shell after confirmation. Up to four tabs may run at once. Existing shells keep their directories across project changes. Without a project, a new shell starts in a temporary directory. Hide, maximize or close the panel, use Ctrl+C, or choose **Restart shell** after exit. Reloading, quitting or changing accounts closes the tabs. Shell traffic stays out of chat. Shells can modify files with your macOS permissions and maintain their own history.
- **Background tasks** run independently of chats. Choose a saved built-in model, enter a title and goal and optionally choose a future local time. Tasks are read-only by default. Work can continue after switching chats, signing out or quitting the UI while the computer is awake. Stop the service to interrupt active work and pause the queue. Only the approved model connection receives the task. If that connection changes or is removed, choose a replacement before retrying. Each retry requires new approval and may incur another charge.
- **[Routines and templates](apps/docs/content/docs/tasks.mdx)** let you start from a sentence such as `Every Monday at 9:15 am summarize meeting notes`, a saved instruction or the calendar editor. Review the next three occurrences and confirm the model and project. Recurring runs are read-only. Choose **Run now**, **Pause**, **Resume** or **Run history** in **Background tasks → Routines**. After a reboot, open the app to restart the local service.
- **Notifications** opens from the bell. Select a completion, failure, interruption or review request to open the corresponding run. Marking it read leaves the result intact. Deleting a run removes the notification. Templates, schedules and results are stored in private, unencrypted files on this computer.
- **Let the assistant edit a separate copy** in **Background tasks → New task** requires a local Git installation and a repository with a commit. Check the provider, branch, starting commit and folder in the system prompt. The task gets a Git worktree from that commit when it starts. Uncommitted edits, ignored local files and foreground grants stay behind. Use **Review changes** to compare files or **Show folder** to open the location in your file manager. Switching the copy to another branch or commit stops the worker. Review includes files the assistant created that Git ignores. Save or commit your changes yourself. Nothing is committed, merged or pushed automatically.
- **Remove copy** moves a clean checkout to the system trash and keeps the branch and saved answer. Even ignored files block removal. If the folder is already missing, you can unlink its task record without changing files or Git. Missing answers do not prevent review. Bulk cleanup keeps tasks with an attached copy.

## Connect local tools

Use **Settings → Local tools → Find installed tools** to look for `codex` and `pi` on PATH and in common macOS locations. You can pick a trusted executable instead. For fixed installations, set `KIPIVO_CODEX_BIN`, `KIPIVO_PI_BIN` or `KIPIVO_ACP_BIN` to absolute paths before launching. Codex and Pi picker selections last for this launch; the selected ACP executable path is persisted in the profile (`acp.json`) and re-verified on every launch. Each tool uses its own login. Configure its default model before opening a conversation.

| Connection | How it runs                                                                                                                                                                                                                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Codex CLI  | `codex exec --json` receives the prompt on stdin. Only successfully completed threads resume. Read-only is the default. Workspace write also permits commands in the CLI's workspace sandbox, including temporary files. Codex can maintain its own session files.                                     |
| Pi CLI     | Pi RPC runs with `--no-session` and the configured default model. The default tools are read, grep, find and ls. A write grant adds only project edit and write tools. Pi can read outside the project. It may need `fd` for file discovery.                                                           |
| ACP        | Choose a trusted ACP v1 executable that starts without arguments and communicates over stdio. It handles its own authentication. Kipivo serves project-scoped file reads/writes, Seatbelt-sandboxed per-command terminals (`kipivo-core exec`), and permission requests with one-time native approval. |

The first prompt requires native approval for the selected program and project. External programs run as your local user and can contact their own services. The built-in browser grant is exclusive to the bundled agent. Switching tools starts a new conversation.

## Accounts and storage

Open **Settings → Account** and start sign-in. Check the site in the native prompt, sign in through your browser and approve only if the account and eight-character code match. If needed, open the displayed device page and enter the code. Cancel from the desktop at any time before the session is saved. Desktop sign-out leaves the browser session alone. If the server cannot confirm revocation, remove the device from your web account.

To set the packaged sign-in site, add `APP_URL=https://mygo.kipivo.com` to the repository root `.env` and run `bun run build:desktop`. A shell or CI variable takes precedence over the file. If neither sets it, the build uses `https://mygo.kipivo.com`. The installer contains only the public HTTPS origin and needs no `.env` at runtime. Rebuild to change the packaged default.

Development defaults to `http://127.0.0.1:3100`. Set `APP_URL` in the launch environment to override either default. HTTPS is required except for loopback in development. The website must expose the existing desktop device API.

The app saves **unencrypted local files** under `~/.kipivo-mygo/desktop`, with private directories (`0700`) and files (`0600`). Development uses `~/.kipivo-mygo/development`.

| Data                                   | Location and scope                                                                                                                                            |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| User settings                          | `settings.json` stores local preferences. Six portable preferences sync with your signed-in account; default source and terminal shell stay on this computer. |
| Model connections and API keys         | `providers.json` is shared by this profile. Saved keys stay out of the WebView. Changing a remote endpoint requires its own credential.                       |
| Optional local chat history            | `history/` is separated by guest or verified account. Visible questions and replies may include source text.                                                  |
| Background goals, metadata and answers | `tasks/` persists independently of chat history until deletion. Each account sees its own list.                                                               |
| Desktop session                        | `sessions/` stores a bearer credential per website. The native host verifies it before showing saved account data.                                            |

Switching accounts clears drafts, grants, active projects and terminal tabs. If a saved session cannot be verified at startup, use local chat without history or tasks until verification succeeds. Local files, CLI credentials, shell history and provider settings share the same operating system user. Models may retain submitted prompts and permitted tool results under their own policies.

## Develop

The API, web app, documentation site, relay and database migrations run on Bun 1.5.0. Their production images use Bun throughout. Node.js 24 is still required for workspace tools, tests and desktop automation. See [the service deployment guide](./docs/services/database-and-api.md#railway-deployments) for Railway settings.

Use macOS with Xcode Command Line Tools, Go 1.27.3, Node.js 24.24.0, Bun 1.5.0 and a Rust toolchain with Cargo. Install the Rust target matching Node's architecture (`aarch64-apple-darwin` or `x86_64-apple-darwin`). Desktop commands build the Go host with CGO disabled and ignore settings from `go env -w` and parent Go workspaces. Export any required Go cache or proxy settings in your shell.

```sh
bun install --frozen-lockfile
bun run dev:desktop
```

The first desktop run checks the [pinned Bun and ripgrep archives](./apps/desktop/scripts/release.json) against SHA-256 hashes and caches them under `apps/desktop/.cache/downloads`. Vite serves the desktop React UI on loopback with Fast Refresh. The desktop dev runner watches `packages/agent/src` and recompiles the standalone `kipivo-agent` binary with Bun 1.5. A successful rebuild takes effect on the next turn and retains completed conversation context. Restart the dev process for Go changes. The packaged UI uses embedded assets.

Keep the versioned ZIP and its matching `.release.json` together for verification. Only the ZIP is needed to install. Rebuild older archives without a manifest before running the new verifier. See [desktop releases](./docs/desktop/releases.md#desktop-releases) for version updates and checksums.

Run `bun run --filter @kipivo/agent test` to test the Pi worker without building the desktop app.

| Command                      | Purpose                                                                                                                                         |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run cli`                | Run internal workspace/desktop automation (`bun run cli -- --help`, `doctor`, `clean`, `check`, `db`, `desktop`, `ci`, `release`).              |
| `bun run dev:desktop`        | Start the MyGo desktop app with Vite Fast Refresh and live worker rebuilds.                                                                     |
| `bun run dev:web`            | Start `apps/web` and `apps/api` together for local full-stack development.                                                                      |
| `bun run dev:api` / `:relay` | Start the API or WebSocket relay individually.                                                                                                  |
| `bun run dev:docs`           | Start the Fumadocs documentation site on `http://127.0.0.1:3200`.                                                                               |
| `bun run start:docs`         | Serve the built documentation site with Nitro's Bun output.                                                                                     |
| `bun run clean`              | Clean build outputs and runtime caches (pass `-- --deep` to also remove Rust `target/`, Playwright `.cache/`, and desktop download caches).     |
| `bun run check`              | Check lint, formatting, architecture boundaries, Drizzle migrations, workspace TypeScript, all JS/TS tests, and builds.                         |
| `bun run check:all`          | Run `bun run check` plus desktop Go/Rust checks (`gofmt`, bindings verification, `go vet -tags=e2e`, `go test -race`, `cargo fmt/clippy/test`). |
| `bun run test:e2e`           | Run Playwright browser end-to-end tests against `apps/web` and `apps/api` (`bun run cli browser install` installs Chromium).                    |
| `bun run build:desktop`      | Build and verify the signed app, ZIP and matching `.release.json` under `apps/desktop/dist/`.                                                   |
| `bun run cli desktop <cmd>`  | Run a desktop task such as `build-agent`, `runtime` or `dev --test`. See `bun run cli desktop --help` for the full list.                        |

For optional CLI checks, pass installed executable paths:

```sh
KIPIVO_TEST_CODEX="$(command -v codex)" KIPIVO_TEST_PI="$(command -v pi)" \
  bun run cli desktop integrations
```

The GUI tests require a macOS desktop. Native picker and consent decisions are injected into test builds only. See [desktop architecture](docs/desktop/architecture.md) and [desktop releases](docs/desktop/releases.md) for implementation details, verification and remaining limits.
