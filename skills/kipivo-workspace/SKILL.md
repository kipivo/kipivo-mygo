---
name: kipivo-workspace
description: Maintain Kipivo MyGo's Bun + Node workspace, TypeScript presets, Turborepo caches, Oxlint, Oxfmt, Lefthook, and GitHub Actions. Use when adding packages, upgrading dependencies, maintaining project skills, or diagnosing failed checks.
---

# Kipivo MyGo workspace

Start with the root [package.json](../../package.json), [bunfig.toml](../../bunfig.toml), and [ARCHITECTURE.md](../../ARCHITECTURE.md).

## Dependencies and workspace packages

- Follow the root `packageManager` and `engines` fields. The optional [mise.toml](../../mise.toml) pins Node, Bun and Go versions. Use the [workspace conventions](../../AGENTS.md#development-conventions) for package names, dependency specifiers and TypeScript imports.
- For a new workspace member, register allowed dependencies in [scripts/architecture-checks/run.mjs](../../scripts/architecture-checks/run.mjs) and cover both permitted and forbidden imports in [run.test.mjs](../../scripts/architecture-checks/run.test.mjs).
- After changing dependencies, run `bun install`, inspect `bun.lock`, and verify `bun install --frozen-lockfile`. Approved dependency skills linked by [dependency-skills.mjs](../../scripts/workspace/dependency-skills.mjs) stay local to the checkout.
- Edit [project skills](../../skills/) at the repository root. Follow the [discovery links](../../AGENTS.md#project-skills) and run `bun run cli check skills` after moving a skill or changing its metadata.
- Check the [shared presets](../../packages/tsconfig/) before adding a compiler override in one package.
- [vitest.config.ts](../../vitest.config.ts) creates one project per workspace package plus `scripts`. Use `bun run test --project <package-name>` for targeted runs. Keep Playwright browser tests under `tests/`.

## Internal workspace CLI (`bun run cli`)

- Workspace and desktop automation share lazy-loaded `citty` entry points in [scripts/cli.mjs](../../scripts/cli.mjs) and [apps/desktop/scripts/cli.mjs](../../apps/desktop/scripts/cli.mjs). Run `bun run cli -- --help` to list command groups (`check`, `db`, `browser`, `start`, `turbo`, `desktop`, `doctor`, `ci`, `clean`, `release`).
- Keep the `scripts/cli.mjs` and `apps/desktop/scripts/cli.mjs` handlers thin (metadata, args, delegation only) and put testable logic in `scripts/<domain>/*.mjs` or `apps/desktop/scripts/lib/*.mjs` with adjacent `*.test.mjs` coverage. Keep `citty` out of `apps/*/src` and `packages/*`.
- Use `bun run cli doctor` to verify local toolchains, `bun run cli ci detect-desktop` to preview desktop CI triggers, `bun run cli clean -- --dry-run` to inspect removable caches/outputs without touching `.publishing` reservations, and `bun run cli release bump-helper` to update pinned Bun/ripgrep SHA-256 digests.

## Build cache and hooks

- Keep API, web, docs, relay and database migrations on the pinned Bun runtime. Run Vite with `bun --bun` for Nitro services. Check [the Railway migration command](../../docs/services/database-and-api.md#railway-deployments) whenever a service image changes.
- Check [turbo.json](../../turbo.json) and [scripts/workspace/turbo.mjs](../../scripts/workspace/turbo.mjs) together. Include all inputs that change output, including assets outside the package.
- Validate hooks with `bun x --no-install lefthook validate` and install them with `bun x --no-install lefthook install`. Pre-commit checks staged files. Pre-push runs `bun run check`.
- When changing scripts or workflows, review [lefthook.yml](../../lefthook.yml), [.github/workflows/ci.yml](../../.github/workflows/ci.yml), and [.github/workflows/release.yml](../../.github/workflows/release.yml) together. Use the [verification matrix](../../AGENTS.md#verification) for affected consumers.

Keep the public `APP_URL` variable scoped to the packaging step of the release workflow. For linker settings, signing and archive verification, follow [kipivo-desktop](../kipivo-desktop/SKILL.md).
