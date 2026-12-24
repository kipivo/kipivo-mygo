# Contributing to Kipivo MyGo

## Branch and scope

- Develop on `canary`. Until the project merges into `main`, treat it as pre-release. You can change internal APIs and unreleased data structures directly. Add compatibility layers for older installations only when a migration requires them.
- Read [ARCHITECTURE.md](./ARCHITECTURE.md) before adding an app, package, or Rust crate. Create only the packages the current feature needs. Extract a shared package when it has two real consumers or isolates a dependency.
- When a contract changes across packages or languages, update its callers, tests, and architecture documentation together. Keep secrets, tokens, full prompts, and user source files out of logs, snapshots, and build artifacts.

## Development conventions

- Write all repository documentation in English, including guides, architecture decisions, and project skills.
- Use the pnpm version pinned in the root `package.json`. Include `pnpm-lock.yaml` with dependency changes. Use `workspace:*` for internal packages, `catalog:` for runtime dependencies, and `catalog:dev` for development tools. Keep the root `Cargo.lock` and `go.sum` in sync with native dependencies.
- Name applications in `apps/<name>` after their directory. Name shared packages in `packages/<name>` as `@kipivo/<name>`. Use public package entry points. Applications must not import one another.
- Extend the appropriate `@kipivo/tsconfig` preset. Use strict TypeScript and `import type` for types. Use `.js` in relative imports and re-exports of `.ts` and `.tsx` modules, including dynamic imports.
- Keep package commands short. Put app-specific automation in `apps/<name>/scripts/` and shared automation in the root `scripts/` directory. Use `.mjs` files and place tests next to the scripts they cover.
- Use explicit imports from `vitest` and place `*.test.ts` or `*.test.tsx` files next to the code they test. Keep script tests alongside their scripts as `*.test.mjs`. Cover observable behavior with isolated data. Extend [boundary tests](./scripts/architecture-checks/run.test.mjs) and [sensitive-path tests](./scripts/architecture-checks/sensitive-paths.test.mjs) when changing architecture or security rules.

## Application boundaries

- Share reusable web views and theme tokens through `@kipivo/ui`. Pass data and actions as props. Preserve TanStack Start's route filenames and regenerate `routeTree.gen.ts` with `pnpm --filter web generate`.
- Keep native desktop permissions, process lifetimes, device credentials, and browser isolation in the Go host (`internal/host`). Keep MyGo runtime calls strictly inside `internal/window`. Refresh WebView bindings with `pnpm generate:desktop`.
- Keep the Go host on `CGO_ENABLED=0`. Run Git status and HEAD reads, OS-level sandboxing and AST/indexing in the single bundled `kipivo-core` subprocess (`crates/core`). Keep working-copy access, diff generation and patch approvals in Go.
- Support desktop builds only on macOS and Windows. Linux is CLI-only. Keep Linux web, API, relay and CI jobs independent of desktop packaging.
- Keep sensitive-path exclusions aligned with `tests/fixtures/sensitive-paths.json` across Go, Rust, and TypeScript.
- The web app uses `@kipivo/auth/client` and `@kipivo/contract/api`. Authentication policy and Drizzle access stay on the server. Preserve session verification, origin checks, and CSRF protection. Review migration SQL and snapshots together. Apply migrations only to an explicitly selected database.

## Verification

Before handing off changes, run `pnpm check` from the repository root. It covers lint, formatting, architecture, skills, migration history, TypeScript, JS/TS tests, and workspace builds. A single `pnpm check:all` covers both `pnpm check` and `pnpm check:desktop`, including `gofmt`, generated WebView bindings, `go vet -tags=e2e`, `go test -race`, `cargo fmt --check`, `cargo clippy`, and `cargo test`.

| Change                      | Additional verification                                                                                                                                                                |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API, auth, or database      | Run `pnpm --filter api test` and verify relevant requests against a disposable database.                                                                                               |
| Web or shared UI            | Run `pnpm test:e2e`. Walk the changed flow in a browser, including keyboard navigation and a narrow viewport.                                                                          |
| Desktop UI, Go host or Rust | Run `pnpm check:desktop` and `pnpm test:desktop:e2e`. For packaging, runtime or helper changes run `pnpm build:desktop`, `pnpm verify:bundle` and `pnpm test:bundle`.                  |
| Agent worker and streams    | Run `pnpm --filter @kipivo/agent test` for the Node worker. Use `pnpm test:integrations` for CLI changes with `KIPIVO_TEST_CODEX` and `KIPIVO_TEST_PI` pointing to installed programs. |
| Localization                | Run `pnpm test --project @kipivo/i18n` for web catalogs or `pnpm test --project desktop` for WebView labels. Follow the relevant UI checks above.                                      |
| Desktop ↔ API auth flow     | Run `pnpm test:integrations` to verify live device login against this repository's `apps/api` with PGlite.                                                                             |

Report what passed and explain the impact of anything left unverified.

## Project skills

Edit project skills in `skills/kipivo-*/` and register them here. Put task-specific guides in each skill’s `references/` directory and link them from `SKILL.md`. Resolve relative links from the document that contains them. `pnpm check:skills` verifies the index, local links, editor metadata and third-party pins.

- Use [kipivo-workspace](./skills/kipivo-workspace/SKILL.md) for pnpm, TypeScript, Turborepo, Lefthook, CI, skill discovery, and troubleshooting failed checks.
- Use [kipivo-desktop](./skills/kipivo-desktop/SKILL.md) for MyGo, the Go host, `kipivo-core` (read-only Git, Seatbelt sandbox and Tree-sitter), ACP, Pi worker, macOS and Windows packaging, WebView translations, and native dialog languages.
- Use [kipivo-web](./skills/kipivo-web/SKILL.md) for routes, browser sessions, shared React views, web translations, and server locale selection.
- Use [kipivo-api](./skills/kipivo-api/SKILL.md) for Hono, oRPC, Better Auth, and database work.
- Consult the pinned [oRPC](./.agents/skills/orpc/SKILL.md), [contract design](./.agents/skills/orpc-contract/SKILL.md), [Turborepo](./.agents/skills/turborepo/SKILL.md), [React](./.agents/skills/vercel-react-best-practices/SKILL.md), and [PostgreSQL](./.agents/skills/supabase-postgres-best-practices/SKILL.md) references as needed.
- Link each project skill from `.agents/skills/<name>` to `../../skills/<name>`. Claude and Cursor use the same discovery directory through relative links. Keep pinned third-party skills in `.agents/skills/` with `skills-lock.json` and leave dependency-generated links untracked. Run `pnpm check:skills` after changes.
