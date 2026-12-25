---
name: kipivo-desktop
description: Work on the MyGo desktop app, Go host, Pi worker, Codex, ACP and Rust helper. Use for native permissions, run cancellation, WebView and dialog localization, or desktop packaging.
---

# Kipivo MyGo desktop

Follow [desktop ownership](../../ARCHITECTURE.md#desktop-ownership) from [WebView actions](../../apps/desktop/src/app/controller.ts) to [session state](../../apps/desktop/src/app/use-desktop-session.ts) or [live turns](../../apps/desktop/src/app/use-turn.ts). Regenerate bindings with `bun run cli desktop generate` after changing the [IPC facade](../../apps/desktop/main.go).

- For Pi, Codex, ACP, Rust tools, cancellation, PTYs or grants, read [runtime and consent](./references/runtime.md).
- For desktop language preferences, translations and native prompts, read [desktop localization](./references/i18n.md).
- For build settings, login origin, signing or archive failures, read [desktop packaging](./references/packaging.md).

Use `bun run dev:desktop` for live UI and worker edits. For Go-only iteration run `bun run --filter desktop prepare:host` once, then `bun run cli desktop dev-host`. Use disposable profiles and synthetic projects for [desktop verification](../../AGENTS.md#verification).
