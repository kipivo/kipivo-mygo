# Contributing to Kipivo MyGo

## Branch and scope

- Develop on `canary`. Until the project merges into `main`, treat it as pre-release. You can change internal APIs and unreleased data structures directly. Add compatibility layers for older installations only when a migration requires them.
- Read [ARCHITECTURE.md](./ARCHITECTURE.md) before adding an app, package, or Rust crate. Create only the packages the current feature needs. Extract a shared package when it has two real consumers or isolates a dependency.
- When a contract changes across packages or languages, update its callers, tests, and architecture documentation together. Keep secrets, tokens, full prompts, and user source files out of logs, snapshots, and build artifacts.

## Development conventions

- Write all repository documentation in English, including guides, architecture decisions, and project skills.
- Use the Bun version pinned in the root `package.json` alongside Node.js 24 (`mise.toml`). Include `bun.lock` with dependency changes and configure package-manager isolation and supply-chain rules in `bunfig.toml`. Use `workspace:*` for internal packages, `catalog:` for runtime dependencies, and `catalog:dev` for development tools. Keep the root `Cargo.lock` and `go.sum` in sync with native dependencies.
- Name applications in `apps/<name>` after their directory. Name shared packages in `packages/<name>` as `@kipivo/<name>`. Use public package entry points. Applications must not import one another.
- Extend the appropriate `@kipivo/tsconfig` preset. Use strict TypeScript and `import type` for types. Use `.js` in relative imports and re-exports of `.ts` and `.tsx` modules, including dynamic imports.
- Keep package commands short and expose low-frequency or parameterized maintenance tasks through the internal `citty` CLI (`bun run cli`, defined in `scripts/cli.mjs` and `apps/desktop/scripts/cli.mjs`) rather than adding one-off scripts to the root `package.json`. Put app-specific automation in `apps/<name>/scripts/` and shared automation in `scripts/`. Use `.mjs` files across all platforms (no `.sh`/`.ps1` for workspace tooling), put reusable logic in pure modules (`lib/*.mjs` or `scripts/<domain>/*.mjs`) with adjacent `*.test.mjs` tests, pass arguments as arrays without `shell: true`, and keep `citty` strictly in root/desktop `devDependencies`.
- Use explicit imports from `vitest` and place `*.test.ts` or `*.test.tsx` files next to the code they test. Keep script tests alongside their scripts as `*.test.mjs`. Cover observable behavior with isolated data. Extend [boundary tests](./scripts/architecture-checks/run.test.mjs) and [sensitive-path tests](./scripts/architecture-checks/sensitive-paths.test.mjs) when changing architecture or security rules.

## Application boundaries

- Share reusable web views and theme tokens through `@kipivo/ui`. Pass data and actions as props. Preserve TanStack Start's route filenames and regenerate `routeTree.gen.ts` with `bun run --filter web generate`.
- Keep native desktop permissions, process lifetimes, device credentials, and browser isolation in the Go host (`internal/host`). Keep MyGo runtime calls strictly inside `internal/window`, and keep native Go UI views (such as the system tray popover) inside `internal/ui`. Refresh WebView bindings with `bun run cli desktop generate`.
- Keep the Go host on `CGO_ENABLED=0`. Run Git status and HEAD reads, OS-level sandboxing and AST/indexing in the single bundled `kipivo-core` subprocess (`crates/core`). Keep working-copy access, diff generation and patch approvals in Go.
- Support desktop builds only on macOS and Windows. Linux is CLI-only. Keep Linux web, API, relay and CI jobs independent of desktop packaging.
- Keep sensitive-path exclusions aligned with `tests/fixtures/sensitive-paths.json` across Go, Rust, and TypeScript.
- The web app uses `@kipivo/auth/client`, `@kipivo/rpc/client` and types from `@kipivo/contract/api`. Only the API app mounts `@kipivo/rpc/server`. Authentication policy and Drizzle access stay on the server. Preserve session verification, origin checks, and CSRF protection. Review migration SQL and snapshots together. Apply migrations only to an explicitly selected database.

## Workstreams and ownership

Split parallel feature work along runtime and package boundaries so contributors and agents can work independently with minimal merge conflicts.

| Workstream              | Primary paths                                                                                                    | Owns                                                                                                                                                           | Explicit boundaries                                                                                                                                                                 |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop Host (Go)       | `internal/{host,window,ui,diff,agent,browser}/`, `apps/desktop/{main,dialogs,tray}.go`, `apps/desktop/*_test.go` | Workspace revisions, native dialogs/tray UI and grants, `settings.json` and preference sync client, device auth, history/task stores, PTYs, diffs/patches, ACP | Keep `CGO_ENABLED=0`; isolate MyGo runtime to `internal/window`, pure Go views to `internal/ui`, and pure algorithms to `internal/{agent,diff}`; never expose raw paths or secrets. |
| Rust Helper             | `crates/core/`                                                                                                   | Read-only Git status/HEAD (`git-status`, `git-inspect`), macOS Seatbelt sandbox (`exec`), Tree-sitter (`outline`, `map`), sensitive-path checks                | Standalone subprocess only; no network I/O, index writes, or patch/approval ownership.                                                                                              |
| Built-in Agent Worker   | `packages/agent/`                                                                                                | Pi Agent Core loop, `providers.json`, context compaction, project file tools, native tool framing, custom-instruction framing                                  | Never bypass Go host grants or log keys, tokens, or full prompts.                                                                                                                   |
| Desktop UI              | `apps/desktop/src/`                                                                                              | Desktop workbench, settings and data-privacy panels, diff/patch review UI, xterm.js terminal dock, WebView `en`/`zh-CN` labels                                 | Consume `bindings.gen.ts` only; no Node built-ins, `@kipivo/agent`, `@kipivo/i18n/web`, or Tauri.                                                                                   |
| API, Auth, DB & Relay   | `apps/{api,relay}/`, `packages/{db,auth,contract,protocol,rpc}/`                                                 | Drizzle schema/migrations, Better Auth sessions and device flow, oRPC procedures, `/api/desktop/*` bearer routes, WebSocket relay and ticket protocol          | Keep Drizzle queries in `@kipivo/db` or `@kipivo/auth/server`; enforce origin and CSRF checks.                                                                                      |
| Web App, UI & Web i18n  | `apps/web/`, `packages/{ui,i18n}/`, `tests/web.spec.ts`                                                          | Public site, auth/device approval pages, `/console` settings, shared `@kipivo/ui` components/tokens, SSR-safe `en`/`zh-CN` catalogs, Playwright E2E            | Keep server adapters out of browser modules; regenerate `routeTree.gen.ts` after route edits.                                                                                       |
| Docs App                | `apps/docs/`, `docker/Dockerfile.docs`                                                                           | Public Fumadocs MDX reference, architecture and service deployment guides                                                                                      | Keep documentation content public and independent of authentication, database and RPC packages.                                                                                     |
| Tooling, Packaging & CI | `apps/desktop/scripts/`, `scripts/`, `.github/workflows/`, `skills/`, root manifests                             | macOS/Windows desktop builds and manifests (Linux CLI-only), architecture and sensitive-path checks, skill pins, CI and release pipelines                      | Keep Linux jobs independent of desktop packaging; verify bundles against `.release.json`.                                                                                           |

### Coordination rules for parallel work

- **Contracts first**: Land shared schemas and IPC surfaces before parallel implementation—`packages/db` + `packages/contract` + `packages/protocol` for cloud/web features, `apps/desktop/main.go` + `bun run cli desktop generate` for desktop IPC, and `tests/fixtures/*.json` for cross-language rules.
- **Single-writer hotspots**: Avoid concurrent edits by multiple agents to `packages/db/drizzle/` (generate migrations sequentially), `packages/contract/src/api.ts`, `apps/desktop/main.go` + `bindings.gen.ts`, translation catalogs (`packages/i18n/src/messages/*/common.json`, `apps/desktop/src/i18n/{en,zh-CN}.ts`), and lockfiles (`bun.lock`, `go.sum`, `Cargo.lock`).
- **Parity requirements**: Update `en` and `zh-CN` translations together in the same change. Update Go, Rust, and TypeScript together when touching sensitive-path rules, and update `ARCHITECTURE.md` / `docs/desktop/architecture.md` when contracts or boundaries change.
- **Layered verification**: Each workstream runs its own fast checks during development (`bun run test --project <pkg>`, `CGO_ENABLED=0 go test -race`, `bun run cli check rust test`, `bun run --filter api test`). The integrator runs `bun run check:all` plus the applicable checks in the verification matrix before handoff or merge.

## Verification

Before handing off changes, run `bun run check` from the repository root. It covers lint, formatting, architecture, skills, migration history, TypeScript, JS/TS tests, and workspace builds. A single `bun run check:all` covers both `bun run check` and `bun run cli check desktop`, including `gofmt`, generated WebView bindings, `go vet -tags=e2e`, `go test -race`, `cargo fmt --check`, `cargo clippy`, and `cargo test`.

| Change                      | Additional verification                                                                                                                                                                           |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API, auth, or database      | Run `bun run --filter api test` and verify relevant requests against a disposable database.                                                                                                       |
| Web or shared UI            | Run `bun run test:e2e`. Walk the changed flow in a browser, including keyboard navigation and a narrow viewport.                                                                                  |
| Desktop UI, Go host or Rust | Run `bun run cli check desktop` and `bun run --filter desktop test:e2e`. For packaging, runtime or helper changes run `bun run build:desktop`, `bun run cli desktop verify-bundle` and `smoke`.   |
| Agent worker and streams    | Run `bun run --filter @kipivo/agent test` for the agent worker. Use `bun run cli desktop integrations` for CLI changes with `KIPIVO_TEST_CODEX` and `KIPIVO_TEST_PI` pointing to installed tools. |
| Localization                | Run `bun run test --project @kipivo/i18n` for web catalogs or `bun run test --project desktop` for WebView labels. Follow the relevant UI checks above.                                           |
| Desktop ↔ API auth flow     | Run `bun run cli desktop integrations` to verify live device login against this repository's `apps/api` with PGlite.                                                                              |

Report what passed and explain the impact of anything left unverified.

## Project skills

Edit project skills in `skills/kipivo-*/` and register them here. Put task-specific guides in each skill’s `references/` directory and link them from `SKILL.md`. Resolve relative links from the document that contains them. `bun run cli check skills` verifies the index, local links, editor metadata and third-party pins.

- Use [kipivo-workspace](./skills/kipivo-workspace/SKILL.md) for Bun + Node workspace tooling, TypeScript, Turborepo, Lefthook, CI, skill discovery, and troubleshooting failed checks.
- Use [kipivo-desktop](./skills/kipivo-desktop/SKILL.md) for MyGo, the Go host, `kipivo-core` (read-only Git, Seatbelt sandbox and Tree-sitter), ACP, Pi worker, macOS and Windows packaging, WebView translations, and native dialog languages.
- Use [kipivo-web](./skills/kipivo-web/SKILL.md) for routes, browser sessions, shared React views, web translations, and server locale selection.
- Use [kipivo-api](./skills/kipivo-api/SKILL.md) for Hono, oRPC, Better Auth, and database work.
- Consult the pinned [oRPC](./.agents/skills/orpc/SKILL.md), [contract design](./.agents/skills/orpc-contract/SKILL.md), [Turborepo](./.agents/skills/turborepo/SKILL.md), [React](./.agents/skills/vercel-react-best-practices/SKILL.md), and [PostgreSQL](./.agents/skills/supabase-postgres-best-practices/SKILL.md) references as needed.
- Link each project skill from `.agents/skills/<name>` to `../../skills/<name>`. Claude and Cursor use the same discovery directory through relative links. Keep pinned third-party skills in `.agents/skills/` with `skills-lock.json` and leave dependency-generated links untracked. Run `bun run cli check skills` after changes.
