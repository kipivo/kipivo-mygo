import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import { planRelease } from "./go.mjs";
import { readReleaseSite } from "./release-site.mjs";
import { resolveDesktopTarget } from "./target.mjs";

const target = resolveDesktopTarget("darwin", "arm64");

test("only the public origin reaches the release linker and the shell takes precedence", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "kipivo-release-site-"));
  t.onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, ".env");
  const env = {};
  const unrelated = "KIPIVO_PRIVATE_TEST_VALUE=unrelated-fixture\n";
  assert.equal(readReleaseSite({ file, env }), "https://mygo.kipivo.com");
  await writeFile(file, unrelated);
  assert.equal(readReleaseSite({ file, env }), "https://mygo.kipivo.com");
  await writeFile(file, unrelated + 'APP_URL="https://SignIn.Example.test:8443/" # desktop\n');
  const webOrigin = readReleaseSite({ file, env });
  assert.equal(webOrigin, "https://signin.example.test:8443");
  const plan = planRelease({ target, output: "app", webOrigin });
  assert.ok(
    plan.args.some((arg) => arg.endsWith("-X kipivo-mygo/internal/host.packagedSite=" + webOrigin)),
  );
  assert.ok(!plan.args.join(" ").includes("unrelated-fixture"));
  assert.equal(plan.env.KIPIVO_PRIVATE_TEST_VALUE, undefined);
  assert.deepEqual(env, {});
  assert.equal(
    readReleaseSite({ file, env: { APP_URL: "https://ci.example.test:443/" } }),
    "https://ci.example.test",
  );
  await writeFile(file, "APP_URL=http://localhost:3100\n");
  assert.throws(() => readReleaseSite({ file, env }), /APP_URL/);
});

test("reject unsafe or malformed origins before building and keep input out of errors", () => {
  for (const webOrigin of [
    "",
    "http://example.test",
    "https://user:private@example.test",
    "https://example.test/login",
    "https://example.test/..",
    "https://example.test?private",
    "https://example.test#private",
    "https://bad..test",
    "https://-bad.test",
    "https://example.test:0",
    "https://example.test:65536",
    "https://example.test -X main.devPort=1234",
  ]) {
    assert.throws(
      () => planRelease({ target, output: "app", webOrigin }),
      (error) => error.message.startsWith("APP_URL") && !error.message.includes("private"),
    );
  }
});
