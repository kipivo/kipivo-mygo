# Architecture Decision Records (ADRs)

This directory records significant architectural and product-boundary decisions for Kipivo MyGo.

While [ARCHITECTURE.md](../../ARCHITECTURE.md) describes the **current** system topology and module ownership, and [`docs/design/`](../design/run-identity.md) traces concrete protocol mechanics, ADRs capture **why** we chose one boundary over alternatives—and which tempting patterns are explicitly out of scope.

## Lifecycle and status

Each ADR uses a four-digit monotonic number (`NNNN-short-slug.md`) and declares one of the following statuses:

- **Proposed** — Under review before implementation begins.
- **Accepted** — Approved direction and binding constraint for upcoming implementation work.
- **Implemented** — Landed in code, covered by automated tests, and enforced by checks where applicable.
- **Partially Implemented** — Foundational primitives have landed; remaining phases are Accepted and constrained by the record.
- **Superseded by ADR-XXXX** — Replaced by a newer decision; kept for historical context.

When a change alters an invariant covered by an existing ADR, update or supersede that ADR in the same pull request alongside callers, tests, and [ARCHITECTURE.md](../../ARCHITECTURE.md).

## Index

| ADR                                                                       | Title                                                                                | Status                | Scope                                                             |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | --------------------- | ----------------------------------------------------------------- |
| [ADR-0001](./0001-in-process-agent-resilience-and-secret-masking.md)      | In-process agent resilience, outbound secret masking, and batch read-only tools      | Implemented           | `packages/agent`, `internal/agent`, `scripts/architecture-checks` |
| [ADR-0002](./0002-git-read-write-split-and-worktree-tasks.md)             | Read-only Rust Git boundary, Go-owned worktree mutations, and Host RPC preconditions | Partially Implemented | `crates/core`, `internal/host`, `apps/desktop`                    |
| [ADR-0003](./0003-progressive-disclosure-and-intent-driven-ux.md)         | Progressive disclosure and intent-driven UX over unchanged security boundaries       | Partially Implemented | `apps/desktop/src`, `internal/host`                               |
| [ADR-0005](./0005-database-backed-provider-credentials-and-web-search.md) | Database-backed provider credentials and host-controlled web search                  | Implemented           | `apps/api`, `packages/db`, `internal/host`                        |

## Required sections for new ADRs

1. **Status & Context** — Concrete problem, constraints, and external references evaluated.
2. **Decision** — Clear architectural rules and ownership boundaries.
3. **Explicit Non-Goals** — Alternatives considered and rejected, with reasons.
4. **Consequences & Verification** — Trade-offs and automated checks that keep the decision from drifting.
