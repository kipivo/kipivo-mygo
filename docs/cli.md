# Kipivo in a terminal

Use `kipivo` for a conversation or `kipivo -p` for a single answer. Both use the same local Go host as the desktop app. A model connection is required for chat and execution. Listing local records, previewing a schedule and reading a Git diff work offline.

## Run on Linux

Linux requires glibc 2.34 or later. Check with `getconf GNU_LIBC_VERSION`. The bundles do not support musl-only environments such as stock Alpine Linux. Choose `linux-x64.tar.gz` for x86-64 or `linux-arm64.tar.gz` for AArch64. Download the matching `.sha256` file alongside the archive. Run these commands in a directory containing just that release.

```sh
sha256sum -c kipivo-*.tar.gz.sha256
tar -xzf kipivo-*.tar.gz
cd kipivo-*-linux-*/
export PATH="$PWD:$PATH"
kipivo --version
```

Keep the executable and its `Helpers` folder together on every platform. The PATH examples apply to the current shell. Run Kipivo from your project directory, outside the directory containing your private profile. Linux needs no display server. All archives include the runtime and work without an installed Bun, Node.js or Go toolchain.

## Run on macOS

Use the `darwin-arm64` archive on Apple silicon. Intel Macs need a `darwin-x64` build. To build for your own Mac, see [Build from source](#build-from-source). Put one archive and its matching checksum in a directory, then run the following commands.

```sh
shasum -a 256 -c kipivo-*-darwin-*.tar.gz.sha256
tar -xzf kipivo-*-darwin-*.tar.gz
cd kipivo-*-darwin-*/
export PATH="$PWD:$PATH"
kipivo --version
```

## Run on Windows

Use the `windows-x64.zip` terminal archive. Open PowerShell in a directory containing just that ZIP and its matching checksum.

```powershell
$zip = Get-Item .\kipivo-*-windows-x64.zip
$expected = (Get-Content -Raw "$($zip.FullName).sha256").Split(' ')[0]
if ((Get-FileHash -Algorithm SHA256 $zip.FullName).Hash -ne $expected) { throw "Checksum mismatch" }
Expand-Archive -LiteralPath $zip.FullName -DestinationPath .
$env:Path = "$(Join-Path $PWD $zip.BaseName);$env:Path"
kipivo.exe --version
```

You can also run `.\kipivo.exe` inside the extracted directory with `--project C:\path\to\project`. Keep `Helpers` in place. On macOS and Windows, the terminal can reuse the desktop's local model connections and guest task queue.

## First conversation

```sh
cd /path/to/project
kipivo
```

1. Type `/connect` and enter a name, model ID, OpenAI-compatible base URL and API key. The key is masked. Leave it blank for a local server that does not require authentication. The connection is saved before the first request.
2. Ask “What should I read first in this project?” or type `/model` to switch models. The default mode is read-only.
3. Press `/` for suggestions. Use the arrow keys, Tab and Enter. Alt+Enter inserts a line break. Ctrl+C cancels a running request. Use `/exit` to leave. Finished answers remain in terminal scrollback.

`/project PATH` opens a different folder. `/new` starts a fresh conversation. Enter `/mode` to switch between `ask`, `review` and `auto`. If another client removes or changes the selected connection or its fallback list, select a model again with `/model`.

In review mode, `/review` opens the most recent reply with pending changes. Scroll with arrows or Page Up and Page Down. Press `y` to approve that exact revision. Enter declines. `/review 2` checks a single proposal and `/reject` discards the current reply's pending proposals. Repeat `/review` to reach older replies.

`/mode auto` asks for permission to write project files during the conversation. `/undo` asks before restoring the latest automatic batch. Each turn has its own snapshot. An intervening manual edit blocks another write to that file in the same turn and blocks undo of the stale batch.

Use `--lang zh-CN` or `--lang en` to override the terminal language. Use `--model NAME_OR_ID` to select a saved model. To configure a connection in a script, pass a key on standard input from a trusted secret source. Avoid putting keys in shell arguments or command history.

```sh
kipivo models
your-secret-reader | kipivo models add --name Work --model MODEL_ID \
  --base-url https://api.example.com/v1 --key-stdin
kipivo models add --help
```

## Commands and pipes

Interrupting an open input pipe cancels the command with exit code 130, including during `models add --key-stdin`. Partial input is discarded.

```sh
kipivo -p "Which tests exercise the scheduler?"
git diff --staged | kipivo chat --project . "Summarize risks"
kipivo -C ./project --json -p "Describe the entry points"
kipivo changes
kipivo changes README.md
```

The combined prompt and standard input are limited to 16,000 characters. Inspect piped content first. The model receives it along with any files it reads. `--json` prints one answer object or list to stdout. Errors go to stderr. The process returns 0 for success, 2 for invalid input, 130 for an interrupted request and 1 for other failures. An unsuccessful `tasks wait` can return the final result on stdout as well as an error on stderr.

An unattended invocation cannot approve a patch, enable automatic editing or authorize a new billable task. JSON output disables confirmations. Run `kipivo --mode review -p "..."` in an interactive terminal to see each proposal before deciding.

## Tasks and schedules

```sh
kipivo tasks add --title "Review notes" "Summarize this week's meeting notes"
kipivo tasks list
kipivo tasks wait TASK_ID --json
kipivo notifications
kipivo notifications read TASK_ID
kipivo schedule --dry-run --zone Asia/Shanghai "Every weekday at 9 am prepare a daily report"
kipivo schedule --repeat weekly --days 1,5 --time 09:00 --zone Asia/Shanghai "Review open items"
kipivo routines list
kipivo routines pause ROUTINE_ID
kipivo routines history ROUTINE_ID
```

In chat, try “Every Monday at 9 am summarize meeting notes”. A recognized time or a model suggestion creates a draft only. Use `/draft` to review it, `/draft Asia/Shanghai` to specify a time zone, or `/draft discard` to dismiss it. `/schedule` accepts the same options as `kipivo schedule`. The confirmation shows the folder, provider, goal and next runs. Choose an explicit IANA time zone if detection fails.

Use `--at` with an RFC 3339 timestamp for a one-time task. Its offset determines the date used for `{{date}}`. An explicit `schedule --zone` or a natural-language draft uses the selected time zone. The preview and the worker use the same planned local date even if the task runs late. A retry asks you to confirm the saved task ID, title, instruction, project, connection and new timing.

Listing tasks or notifications, checking service status, opening a template and using `--dry-run` leave a stopped worker asleep. Start it explicitly with `kipivo service start` to resume pending work.

Recurring tasks support daily, weekday, weekly, monthly and interval schedules. Missed runs are coalesced into one catch-up unless `--skip-missed` is set. Runs never overlap for the same schedule. Recurring tasks are read-only. They continue while the computer is awake after the terminal exits and can incur provider charges. After a reboot, run `kipivo service start` or run `kipivo serve` in the foreground under your own process supervisor. There is one worker per profile. `service stop` pauses the queue. No system service or login item is installed.

```sh
kipivo templates add --title Brief 'Summarize $ARGUMENTS for {{project}} on {{date}}'
kipivo templates list
kipivo tasks add --template TEMPLATE_ID --args "meeting notes" --dry-run
```

Templates substitute plain text. The host expands the project name and date for execution.

Use `tasks add --worktree` for an isolated editing task. This requires local Git and a committed project. Confirm the branch and destination before execution. Only committed files are copied. Check the result with `kipivo changes --task TASK_ID` and `kipivo changes --task TASK_ID PATH`. Use `git worktree list` to locate the checkout. Review and preserve any changes before removing it with Git. Then run `kipivo tasks release TASK_ID` to unlink the missing copy. This command never deletes a directory or branch. No automatic commit, push or merge occurs.

## Local data and permissions

- Linux uses `~/.kipivo-mygo/cli`. On macOS and Windows the production CLI shares the MyGo desktop model connections and guest task queue. `--profile dev` selects the development profile.
- Provider keys are stored in the profile's private local model file. Protect that directory. The terminal does not sign into the desktop account, restore desktop chats or save terminal conversations to desktop history. Saved task goals and results persist locally.
- The terminal uses the built-in Pi worker. There is no desktop browser, account web search or model shell tool in this client. The Rust helper provides read-only Git and code structure tools. The Go host checks approvals and owns all file writes.

## Build from source

From this repository, install the pinned workspace dependencies with `bun install --frozen-lockfile`. Use Go, Rust, Node.js 24, Bun and a native C compiler for the Rust libraries. On Linux install GNU tar, gzip, unzip, pkg-config and the platform's C build tools. The Go build sets `CGO_ENABLED=0`.

- `bun run dev:cli` builds and opens the terminal in the development profile.
- `bun run cli terminal test` runs the real packaged helpers against a temporary local model fixture. On Linux it checks the glibc symbol requirements of the CLI and all three helpers against the 2.34 baseline.
- `bun run build:cli` writes a native directory, archive and SHA-256 file under `apps/cli/dist/` after verifying an extracted copy.
