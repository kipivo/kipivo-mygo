# Kipivo documentation

Documentation is organized by area so desktop runtime internals, build/release pipelines, cloud services, and design notes each have a single owner.

```text
docs/
├── README.md
├── adr/
│   ├── README.md                                              # ADR lifecycle, index, and authoring rules
│   ├── 0001-in-process-agent-resilience-and-secret-masking.md # In-process masking, fallback chains, batch tools
│   ├── 0002-git-read-write-split-and-worktree-tasks.md        # Read-only Rust Git vs Go worktree mutations & RPC
│   └── 0003-progressive-disclosure-and-intent-driven-ux.md    # Zero-jargon presets & Ask/Review/Auto-edit modes
├── cli.md                 # Terminal commands, inline TUI and Linux packaging
├── desktop/
│   ├── architecture.md      # Ownership, threat model, local storage, Git/patches, limits
│   ├── agent-runtime.md     # Turn lifecycle, tools, model protocols, recovery, paging, JIT guidance
│   └── releases.md          # Go/Rust build rules, bun run cli, CI, packaging, bundle verification
├── services/
│   └── database-and-api.md  # PostgreSQL, Better Auth, OAuth/email, preference sync, OpenAPI & llms.txt
└── design/
    └── run-identity.md      # Run IDs, cancellation protocol, and Mako design reference
```

## Start here

- [Use the Go CLI or interactive terminal](./cli.md)
- [Open a project and choose a model](../README.md#start-here-desktop)
- [Connect Codex, Pi CLI or an ACP agent](../README.md#connect-local-tools)
- [Workspace architecture and module boundaries](../ARCHITECTURE.md)

## Desktop (`docs/desktop/`)

- [Desktop architecture, persistence and limits](./desktop/architecture.md) — ownership boundaries, local storage (`0600`/`0700`), Git status & one-time patch review, and runtime limits.
- [Desktop agent runtime](./desktop/agent-runtime.md) — trace a turn from WebView through Go, Pi (4 model protocols, recovery, `read_output` paging, JIT `AGENTS.md`) and `kipivo-core`, plus external agents and background tasks.
- [Desktop builds, releases and verification](./desktop/releases.md) — `CGO_ENABLED=0` Go/Rust toolchain setup, `bun run cli` automation, CI, macOS/Windows packaging, release manifests, bundle verification, and Tauri parity coverage.

## Web, API and Database (`docs/services/`)

- [PostgreSQL, authentication, preference sync and OpenAPI](./services/database-and-api.md) — in-memory PGlite, Docker Compose setup, production PostgreSQL & Better Auth, OAuth/email flows, `user_preferences` sync, oRPC OpenAPI (`/api/v1/*`, `/api/openapi.json`), `/llms.txt`, and trusted proxy IP configuration.

## Architecture decisions (`docs/adr/`)

- [ADR index and lifecycle](./adr/README.md) — numbered architectural and UX-boundary decisions, rejected alternatives, and verification rules.
- [ADR-0001: In-process agent resilience, outbound secret masking, and batch read-only tools](./adr/0001-in-process-agent-resilience-and-secret-masking.md) — why fallback routing, secret redaction/restoration, and `batch_read`/`batch_search` live inside `kipivo-agent` without a local HTTP proxy or arbitrary shell tool.
- [ADR-0002: Read-only Rust Git boundary, Go-owned worktree mutations, and Host RPC preconditions](./adr/0002-git-read-write-split-and-worktree-tasks.md) — `kipivo-core git-summary`, Go-owned isolated task checkouts and clean-only removal, and triggers for local Host RPC.
- [ADR-0003: Progressive disclosure and intent-driven UX over unchanged security boundaries](./adr/0003-progressive-disclosure-and-intent-driven-ux.md) — one-click provider presets, `Ask` / `Review` / `Auto-edit` composer modes, plain-language change review, and graceful non-Git handling.

## Design notes (`docs/design/`)

- [Run identity and cancellation](./design/run-identity.md) — how Kipivo distinguishes retries at the same workspace revision and how Mako influenced the design.
