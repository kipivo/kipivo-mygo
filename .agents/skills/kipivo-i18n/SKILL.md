---
name: kipivo-i18n
description: Change Kipivo translations or diagnose locale selection in the server-rendered web app, MyGo WebView and native Go dialogs.
---

# Kipivo localization

## Web

- Update [English](../../../packages/i18n/src/messages/en/) and [Simplified Chinese](../../../packages/i18n/src/messages/zh-CN/) together. Use `common.json` for web pages and `shared.json` for language and appearance. Keep phrases complete and match ICU placeholders, formatting and tags.
- Follow the [server resolver](../../../packages/i18n/src/server.ts) through the rendered language attribute to the [web provider](../../../packages/i18n/src/web.ts). Keep the cookie and request headers scoped to one request. Pass translated props to shared UI.
- When adding a language, register it in [index.ts](../../../packages/i18n/src/index.ts), [catalog.ts](../../../packages/i18n/src/catalog.ts) and the web provider. Update the [first-render test](../../../packages/i18n/src/react.test.ts). Run `pnpm --filter @kipivo/i18n typecheck` to regenerate English declarations. Leave generated files out of Git.

## Desktop

- Update both typed dictionaries in [i18n.ts](../../../apps/desktop/src/i18n.ts) and the native wording in [dialogs.go](../../../apps/desktop/dialogs.go) where applicable. Keep paths, warning details and final permission decisions under native control.
- Follow [window preferences](../../../apps/desktop/src/use-preferences.ts) for saved choices and system fallback. The desktop has its own profile and loads no web catalogs. For a new locale, update the selector in [settings.tsx](../../../apps/desktop/src/settings.tsx) and test both the fallback and explicit selection.
- Preserve public error codes until render. Test unknown failures with synthetic diagnostics in [i18n.test.ts](../../../apps/desktop/src/i18n.test.ts). Never interpolate native errors directly.

Follow the [verification matrix](../../../AGENTS.md#verification). Check both languages, narrow layouts, reloads and the next native prompt when applicable.
