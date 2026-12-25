import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "vitest";
import manifest from "../../package.json" with { type: "json" };
import {
  EXPECTED_BUNDLE_FILES,
  verifyBundleContents,
  verifyArchiveRoot,
  verifyProductionMode,
} from "./bundle-verify.mjs";
import { releaseFiles } from "./release.mjs";
import { resolveDesktopTarget } from "./target.mjs";

test("the headless probe requires a successful response from the expected production version", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kipivo-probe-"));
  const bin = join(dir, "Kipivo MyGo");
  const reply = `Kipivo MyGo ${manifest.version} production`;
  try {
    for (const [response, status] of [
      [reply, 0],
      [reply, 1],
      ["Kipivo MyGo 0.0.0 production", 0],
      ["development", 0],
      ["", 0],
    ]) {
      await writeFile(
        bin,
        `#!/bin/sh
test "$1" = "--verify-production" || exit 2
test -z "$MYGO_ENV" || exit 3
test "$HOME" = "$CFFIXED_USER_HOME" || exit 4
test "$#" = 1 || test "$2" = "https://signin.example.test" || exit 5
echo "${response}"
exit ${status}
`,
        { mode: 0o755 },
      );
      if (status === 0 && response === reply) {
        await verifyProductionMode(bin);
        await verifyProductionMode(bin, "https://signin.example.test");
        await assert.rejects(
          verifyProductionMode(bin, "https://wrong.example.test"),
          /login origin/,
        );
      } else await assert.rejects(verifyProductionMode(bin), /production mode and version/);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the archive and its release manifest share a versioned target name", () => {
  for (const arch of ["arm64", "x64"]) {
    const prefix = `dist/Kipivo-MyGo-${manifest.version}-macOS-${arch}`;
    assert.deepEqual(releaseFiles(resolveDesktopTarget("darwin", arch)), {
      zipPath: prefix + ".zip",
      manifestPath: prefix + ".release.json",
    });
  }
});

test("verifyBundleContents accepts the exact file list and rejects missing, extra, or symlinked entries", async () => {
  const root = await mkdtemp(join(tmpdir(), "kipivo-bundle-contents-"));
  const appDir = join(root, "Kipivo MyGo.app");
  try {
    for (const relative of EXPECTED_BUNDLE_FILES) {
      const target = join(appDir, "Contents", relative);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, "ok", { mode: /^(Helpers|MacOS)\//.test(relative) ? 0o755 : 0o644 });
    }
    await verifyBundleContents(appDir);

    for (const relative of [
      "Helpers/kipivo-core",
      "Helpers/rg",
      "Helpers/kipivo-agent",
      "MacOS/Kipivo MyGo",
    ]) {
      const executable = join(appDir, "Contents", relative);
      await chmod(executable, 0o644);
      await assert.rejects(() => verifyBundleContents(appDir), /invalid/);
      await chmod(executable, 0o755);
    }
    const empty = join(appDir, "Contents", "Resources", "licenses", "BUN-LICENSE.txt");
    await writeFile(empty, "");
    await assert.rejects(() => verifyBundleContents(appDir), /invalid/);
    await writeFile(empty, "ok");
    const orphan = join(appDir, "orphan");
    await writeFile(orphan, "synthetic");
    await assert.rejects(() => verifyBundleContents(appDir), /unexpected/);
    await rm(orphan);
    const extra = join(appDir, "Contents", "Resources", "extra.txt");
    await writeFile(extra, "nope");
    await assert.rejects(() => verifyBundleContents(appDir), /unexpected: Resources\/extra\.txt/);
    await rm(extra);

    const removed = join(appDir, "Contents", "Helpers", "rg");
    await rm(removed);
    await assert.rejects(() => verifyBundleContents(appDir), /missing: Helpers\/rg/);

    await symlink("kipivo-agent", removed);
    await assert.rejects(() => verifyBundleContents(appDir), /unexpected: Helpers\/rg/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the extraction directory contains exactly one real application directory", async () => {
  const root = await mkdtemp(join(tmpdir(), "kipivo-zip-"));
  try {
    const app = join(root, "Kipivo MyGo.app");
    await mkdir(app);
    await verifyArchiveRoot(root);
    const extra = join(root, "unexpected.txt");
    await writeFile(extra, "synthetic");
    await assert.rejects(() => verifyArchiveRoot(root), /unexpected/);
    await rm(extra);
    await rm(app, { recursive: true });
    await symlink("elsewhere", app);
    await assert.rejects(() => verifyArchiveRoot(root), /unexpected/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
