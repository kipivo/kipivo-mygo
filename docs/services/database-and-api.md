# PostgreSQL, authentication and API

## Try the app in memory

Run `bun run dev:web` from a checkout without a configured `DATABASE_URL`. The web app listens on `http://127.0.0.1:3100` and forwards `/api/*` to the API on port 3101. In development, the API creates an in-memory PGlite database, applies the checked-in Drizzle migrations and generates a temporary Better Auth secret. Accounts and sessions disappear when the API restarts. Start a fresh development session after changing database settings.

## Keep local accounts with Docker

Use a local Docker engine with [Compose support for `up --wait`](https://docs.docker.com/reference/cli/docker/compose/up/) and a checkout without a root `.env`. Run these commands from the repository root.

```sh
bun run db:setup
bun run dev:web
```

The first setup creates a private, Git-ignored `.env` with independent random database and authentication secrets. It starts PostgreSQL 17 on `127.0.0.1:55431`, waits for a healthy server, verifies its published address and applies the migrations. Keep the generated file with its volume. The [PostgreSQL image](https://hub.docker.com/_/postgres) initializes its password only when the volume is first created.

| Command               | Effect                                                                                                      |
| --------------------- | ----------------------------------------------------------------------------------------------------------- |
| `bun run db:setup`    | Start the local database and apply pending migrations. Safe to repeat with the same settings.               |
| `bun run db:up`       | Start or resume the local database without applying migrations.                                             |
| `bun run db:down`     | Stop and remove the project's container and network. Retain the local volume and `.env`.                    |
| `bun run db:generate` | Generate a migration and snapshot after editing `packages/db/src/schema.ts`. Review both before committing. |
| `bun run db:check`    | Check the migration snapshots offline.                                                                      |
| `bun run db:migrate`  | Apply migrations to the explicit `DATABASE_URL` in the shell or root `.env`. Check the target first.        |

The Compose commands use a project name derived from the checkout path. Use distinct free ports before the first setup in a second worktree. Its `.env` will record those ports together with the matching web origin and API upstream.

```sh
KIPIVO_DB_PORT=55432 WEB_PORT=3200 API_PORT=3201 bun run db:setup
```

Setup refuses to replace existing settings or migrate an unrelated URL. If a local volume exists but its configuration is missing, restore that checkout's `.env` before restarting. Use `bun run db:down` before moving a checkout. The new path identifies a different Compose project.

## Use an existing PostgreSQL server

Use [the environment template](../../.env.example) for a separately managed database. The shell takes precedence over the root `.env`. In production, supply these values to the relevant processes through the deployment environment.

- Set `DATABASE_URL` to a PostgreSQL connection string for the API and the migration job.
- Set `BETTER_AUTH_URL` to the public web origin. Use HTTPS outside local development. Include the port when relevant and omit paths, query strings and fragments.
- Give the API a persistent `BETTER_AUTH_SECRET` generated from at least 32 random bytes. Store it in a secret manager. Changing it invalidates existing signed cookies.
- Give the API a persistent `KIPIVO_CREDENTIALS_KEY` generated from exactly 32 random bytes and encoded as base64url. Store it in the same secret manager. It encrypts provider keys before they enter PostgreSQL, and changing it without a rotation plan makes existing credential ciphertext unreadable.
- Set `API_UPSTREAM_URL` on the web server to the internal API origin. The web application forwards same-origin authentication and RPC requests. The browser never needs database credentials or the Better Auth secret.

Review the migration SQL and confirm the database target before running `bun run db:migrate`. Production startup requires the database URL, authentication secret, credential encryption key and a reachable database. It leaves schema changes to the explicit migration step. The production build has no in-memory database fallback.

### Railway deployments

Build the API service from the repository root with [docker/Dockerfile.api](../../docker/Dockerfile.api). Set its pre-deploy command to `bun packages/db/src/migrate.mjs` and its health check path to `/api/health`. Leave the start command unset so Railway uses the image's `CMD`.

Build the public documentation service from the repository root with [docker/Dockerfile.docs](../../docker/Dockerfile.docs). Set its health check path to `/` and leave the start command unset so Railway uses the image's `CMD`. The docs app defaults to port `3200` locally and honors Railway's injected `PORT` in production. The docs service has no database, authentication or API dependency and can be deployed independently of the API and web services.

Bun runs the bundled migration entry point and reads the Drizzle migrations under `/app/packages/db`. In a checkout, `bun run db:migrate` runs the TypeScript source directly. Keep the pre-deploy command in sync with the runtime image when rolling back across runtime versions.

## Device sign-in, preference sync and OpenAPI

The desktop sign-in migrations add the `device_code` table and index its `user_id` foreign key for cascading deletes. The API removes expired requests when issuing a new code. Approved codes can be redeemed once for an independent session. Treat device codes, session tokens, cookies and authorization headers as secrets. Keep request bodies and credentials out of proxy logs. Set the [desktop sign-in origin `APP_URL`](../../README.md#accounts-and-storage) to match `BETTER_AUTH_URL`.

Portable user settings live in the `user_preferences` table (`user_id` primary key referencing `user.id` with cascading deletes). It stores only the six non-sensitive portable preferences (`locale`, `theme`, `send_key`, `expand_tools`, `terminal_font_size`, `custom_instructions`) synced across the web console (`/api/rpc/*`, `/api/v1/preferences`) and desktop bearer routes (`/api/desktop/preferences`). Account-level provider credentials live in `provider_credentials` as application-encrypted ciphertext. Machine-specific desktop settings, local model profiles and chat history remain local-only.

The API exposes the oRPC v2 contract over both browser RPC (`/api/rpc/*`) and OpenAPI 3.1 REST endpoints (`/api/v1/*`, schema at `/api/openapi.json`). The web app also serves `/llms.txt` and `/llms-full.txt` (with `/llm.txt` redirecting to `/llms.txt`) for machine-readable product and API discovery.

## Optional OAuth, account linking and email flows

`bun run dev:api` and `bun run dev:web` read the API settings from the workspace root `.env` file. Shell values take precedence. Restart the API after changing these settings. Playwright disables OAuth and email and uses local proxy settings even when your shell or `.env` enables integrations.

- **GitHub and Google OAuth**: Set `GITHUB_CLIENT_ID` with `GITHUB_CLIENT_SECRET`, and/or `GOOGLE_CLIENT_ID` with `GOOGLE_CLIENT_SECRET`, in the API environment. Register `<BETTER_AUTH_URL>/api/auth/callback/github` and `<BETTER_AUTH_URL>/api/auth/callback/google` with each provider. OAuth tokens are encrypted at rest with `BETTER_AUTH_SECRET`. Same-email account linking is enabled for trusted providers, and users must keep at least one connected sign-in method.
- **Email verification, password reset and magic links**: Configure either `RESEND_API_KEY` with `AUTH_EMAIL_FROM`, or `AUTH_EMAIL_WEBHOOK_URL` (HTTPS in production, loopback HTTP allowed locally) with an optional `AUTH_EMAIL_WEBHOOK_SECRET`. When configured, the API sends verification emails on sign-up, supports password reset via `/reset-password`, and enables hashed single-use magic-link sign-in. Never log reset, verification or magic-link URLs.
- **Active sessions and account settings**: Signed-in users can update their name, change or set a password, connect or disconnect OAuth providers, and list or revoke active browser and desktop sessions from the web app without exposing raw session tokens to the browser.

## Client addresses and rate limits

The web server uses the address of the incoming connection by default. It replaces the `X-Real-IP` header when it forwards a request. The API checks the address of its own peer before passing a single address to [Better Auth](https://better-auth.com/docs/concepts/rate-limit). A direct request uses its connection address. An unknown connection never inherits an address from the request headers.

- Leave `WEB_TRUSTED_PROXY_IPS` unset when clients connect directly. Behind a reverse proxy, set it to the exact IP addresses of the proxies that connect to the web server. Configure each proxy to overwrite `X-Real-IP` with one verified client address on every request.
- `API_TRUSTED_PROXY_IPS` defaults to `127.0.0.1,::1` for the local web server. For a separate web host, replace this list with its private source addresses. Restrict API access to those hosts.
- Both lists take comma-separated IPv4 or IPv6 addresses or non-zero CIDR subnets (for example, `fd12::/16` for a private network). Set either variable to `none` to disable trust on that hop. Blank values use the defaults. Wildcards and `/0` subnets are rejected. A missing or malformed forwarded address falls back to the connection address.

Verify that sessions from different clients have distinct addresses after deployment. When a proxy address appears for every client, check both lists and the header set by the edge proxy before changing any rate limits.
