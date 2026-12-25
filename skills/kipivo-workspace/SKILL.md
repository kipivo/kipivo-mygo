---
name: kipivo-workspace
description: Maintain Kipivo MyGo's pnpm workspace, TypeScript presets, Turborepo caches, Oxlint, Oxfmt, Lefthook, and GitHub Actions. Use when adding packages, upgrading dependencies, maintaining project skills, or diagnosing failed checks.
---

# Kipivo MyGo workspace

Start with the root [package.json](../../package.json), [pnpm-workspace.yaml](../../pnpm-workspace.yaml), and [ARCHITECTURE.md](../../ARCHITECTURE.md).

## Dependencies and workspace packages

- Follow the root `packageManager` and `engines` fields. The optional [mise.toml](../../mise.toml) pins Node, Bun and Go versions. Use the [workspace conventions](../../AGENTS.md#development-conventions) for package names, dependency specifiers and TypeScript imports.
- For a new workspace member, register allowed dependencies in [scripts/architecture-checks/run.mjs](../../scripts/architecture-checks/run.mjs) and cover both permitted and forbidden imports in [run.test.mjs](../../scripts/architecture-checks/run.test.mjs).
- After changing dependencies, run `pnpm install`, inspect `pnpm-lock.yaml`, and verify `pnpm install --frozen-lockfile`. Dependency skills installed by pnpm stay local to the checkout.
- Edit [project skills](../../skills/) at the repository root. Follow the [discovery links](../../AGENTS.md#project-skills) and run `pnpm check:skills` after moving a skill or changing its metadata.
- Check the [shared presets](../../packages/tsconfig/) before adding a compiler override in one package.
- [vitest.config.ts](../../vitest.config.ts) creates one project per workspace package plus `scripts`. Use `pnpm test --project <package-name>` for targeted runs. Keep Playwright browser tests under `tests/`.

## Internal workspace CLI (`pnpm cli`)

- Workspace and desktop automation share lazy-loaded `citty` entry points in [scripts/cli.mjs](../../scripts/cli.mjs) and [apps/desktop/scripts/cli.mjs](../../apps/desktop/scripts/cli.mjs). Run `pnpm cli --help` to list command groups (`check`, `db`, `browser`, `start`, `turbo`, `desktop`, `doctor`, `ci`, `clean`, `release`).
- Keep `commands/*.mjs` thin (metadata, args, delegation only) and put testable logic in `scripts/<domain>/*.mjs` or `apps/desktop/scripts/lib/*.mjs` with adjacent `*.test.mjs` coverage. Keep `citty` out of `apps/*/src` and `packages/*`.
- Use `pnpm cli doctor` to verify local toolchains, `pnpm cli ci detect-desktop` to preview desktop CI triggers, `pnpm cli clean --dry-run` to inspect removable caches/outputs without touching `.publishing` reservations, and `pnpm cli release bump-helper` to update pinned Bun/ripgrep SHA-256 digests.

## Build cache and hooks

- Check [turbo.json](../../turbo.json) and [scripts/workspace/turbo.mjs](../../scripts/workspace/turbo.mjs) together. Include all inputs that change output, including assets outside the package.
- Validate hooks with `pnpm exec lefthook validate` and install them with `pnpm exec lefthook install`. Pre-commit checks staged files. Pre-push runs `pnpm check`.
- When changing scripts or workflows, review [lefthook.yml](../../lefthook.yml), [.github/workflows/ci.yml](../../.github/workflows/ci.yml), and [.github/workflows/release.yml](../../.github/workflows/release.yml) together. Use the [verification matrix](../../AGENTS.md#verification) for affected consumers.

Keep the public `APP_URL` variable scoped to the packaging step of the release workflow. For linker settings, signing and archive verification, follow [kipivo-desktop](../kipivo-desktop/SKILL.md).
