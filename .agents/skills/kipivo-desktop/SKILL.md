---
name: kipivo-desktop
description: Change the MyGo desktop app, Go host, agent protocols, Node.js Pi worker, Rust helper or signed macOS archive. Use for run cancellation, native grants, PTYs and packaging.
---

# Kipivo MyGo desktop

## Find the owner

Read the [desktop architecture](../../../ARCHITECTURE.md#desktop-ownership) before moving a boundary. Follow the [runtime walkthrough](../../../docs/agent-runtime.md) for a prompt or tool call and the [scope guide](../../../docs/scope.md) for permissions and limits.

- **WebView**. Follow [workspace actions](../../../apps/desktop/src/controller.ts) into [session state](../../../apps/desktop/src/use-desktop-session.ts) or [live turns](../../../apps/desktop/src/use-turn.ts). Keep native decisions in Go. Regenerate bindings with `pnpm generate:desktop` after changing the [IPC facade](../../../apps/desktop/main.go).
- **Streams**. Put isolated CLI frame decoding and reply assembly in [internal/agent](../../../internal/agent/). Test with synthetic frames. Preserve the [run ID protocol](../../../docs/design/run-identity.md) for early stops and stale callbacks.
- **Processes and consent**. Keep identity checks, ACP callbacks, cancellation and grants in [internal/host](../../../internal/host/). The [Pi transport](../../../internal/host/line_worker.go) orders prompts, tool replies and aborts. Keep MyGo imports in [internal/window](../../../internal/window/).
- **Tools**. The [Node worker](../../../packages/agent/src/kernel.ts) calls the host through framed stdio. The [Rust helper](../../../crates/core/src/main.rs) runs in a subprocess with CGo disabled. Update [shared fixtures](../../../tests/fixtures/) when wire formats or sensitive paths change.

## Reproduce and verify

Use `pnpm dev:desktop` for live UI and worker edits. For Go-only iteration run `pnpm prepare:host` once, then `pnpm dev:host`. Use disposable profiles and synthetic projects for native tests.

Trace [release inputs](../../../apps/desktop/scripts/lib/release-inputs.mjs), [APP_URL](../../../apps/desktop/scripts/lib/release-site.mjs) and [archive checks](../../../apps/desktop/scripts/lib/bundle-verify.mjs) for packaging problems. Follow the [verification matrix](../../../AGENTS.md#verification) for affected consumers.
