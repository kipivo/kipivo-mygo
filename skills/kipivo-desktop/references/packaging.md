# Desktop builds and archive verification

Pushes build Windows x64 by default. A manual run can select macOS. Local packaging follows the host. Verify PE headers and Windows profile, locking and ConPTY tests for the unsigned portable ZIP. Keep the macOS signature, Mach-O and visible WebView checks on a Mac.

For version or checksum changes, follow [desktop releases](../../../docs/scope.md#desktop-releases). Edit [download pins](../../../apps/desktop/scripts/release.json) for upstream archives. Generate the matching `.release.json` with `pnpm build:desktop` and verify the pair before uploading.

Trace the [target](../../../apps/desktop/scripts/lib/target.mjs) and [Go plan](../../../apps/desktop/scripts/lib/go.mjs) before changing build flags. Keep the Go host on `CGO_ENABLED=0`. The [release staging area](../../../apps/desktop/scripts/lib/release-inputs.mjs) must leave development assets untouched.

For a sign-in origin issue, compare the [desktop workflow](../../../.github/workflows/desktop.yml) with the [release reader](../../../apps/desktop/scripts/lib/release-site.mjs). A shell or CI value for `APP_URL` takes precedence over the root `.env`. Only the validated HTTPS origin belongs in the executable. Keep the environment file and private settings out of the WebView and archive.

Follow the [verification matrix](../../../AGENTS.md#verification). The [archive verifier](../../../apps/desktop/scripts/lib/bundle-verify.mjs) checks the extracted app, including its packaged background worker. The [smoke test](../../../apps/desktop/scripts/smoke.mjs) also requires a visible WebView. See [verification coverage](../../../docs/scope.md#verification) to distinguish the packaged executable from tests using the checkout and shipped helpers.
