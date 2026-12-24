---
name: kipivo-node-tooling
description: Maintain Kipivo MyGo's pnpm workspace, TypeScript presets, Turborepo caches, Oxlint, Oxfmt, Lefthook, and GitHub Actions. Use when adding packages, upgrading dependencies, or diagnosing failed checks.
---

# Kipivo MyGo Node.js tooling

Start with the root [package.json](../../../package.json), [pnpm-workspace.yaml](../../../pnpm-workspace.yaml), and [ARCHITECTURE.md](../../../ARCHITECTURE.md).

## Dependencies and workspace packages

- Follow the root `packageManager` and `engines` fields. The optional [mise.toml](../../../mise.toml) pins Node and Go versions. Use the [workspace conventions](../../../AGENTS.md#development-conventions) for dependency specifiers.
- Give each new app or package a distinct responsibility. Use unscoped names for apps and `@kipivo/<directory-name>` for shared packages. Register allowed dependencies in [scripts/architecture-checks/run.mjs](../../../scripts/architecture-checks/run.mjs) and cover both permitted and forbidden imports in [run.test.mjs](../../../scripts/architecture-checks/run.test.mjs).
- After changing dependencies, run `pnpm install`, inspect `pnpm-lock.yaml`, and verify `pnpm install --frozen-lockfile`. Dependency skills installed by pnpm stay local to the checkout.
- Select a shared preset from `packages/tsconfig` via `@kipivo/tsconfig`. Preserve strict TypeScript and explicit `.js` extensions on relative TS imports.
- [vitest.config.ts](../../../vitest.config.ts) creates one project per workspace package plus `scripts`. Use `pnpm test --project <package-name>` for targeted runs. Keep Playwright browser tests under `tests/`.

## Build cache and hooks

- Check [turbo.json](../../../turbo.json) and [scripts/workspace/turbo.mjs](../../../scripts/workspace/turbo.mjs) together. Include all inputs that change output, including assets outside the package.
- Validate hooks with `pnpm exec lefthook validate` and install them with `pnpm exec lefthook install`. Pre-commit checks staged files. Pre-push runs `pnpm check`.
- When changing scripts or workflows, review [lefthook.yml](../../../lefthook.yml), [.github/workflows/ci.yml](../../../.github/workflows/ci.yml), and [.github/workflows/desktop.yml](../../../.github/workflows/desktop.yml) together. Run `pnpm check:all` from the repository root before handing off.

## Desktop build inputs

For `APP_URL`, follow the [workflow](../../../.github/workflows/desktop.yml) into the [release reader](../../../apps/desktop/scripts/lib/release-site.mjs). Keep the public address scoped to the packaging step. Do not load the root environment into the WebView or copy it to the archive. For host settings and signing, follow [kipivo-desktop](../kipivo-desktop/SKILL.md).
