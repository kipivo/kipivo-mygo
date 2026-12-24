import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";
import { runCargo } from "../../../../scripts/workspace/cargo.mjs";
import { verifyArchitecture } from "./architecture.mjs";
import { coreExecutable } from "./core-artifact.mjs";
import { helperVersions } from "./release.mjs";
import { resolveDesktopTarget } from "./target.mjs";

const binary = {
  reason: "compiler-artifact",
  target: { kind: ["bin"], name: "kipivo-core" },
  profile: { test: false },
  executable: "/tmp/alternate target/release/kipivo-core",
  fresh: true,
};

test("Cargo selection accepts a cached executable and ignores other targets", () => {
  const events = [
    { ...binary, target: { kind: ["bin"], name: "other" } },
    { ...binary, target: { kind: ["custom-build"], name: "kipivo-core" } },
    { ...binary, profile: { test: true } },
    binary,
    { reason: "build-finished", success: true },
  ];
  assert.equal(coreExecutable(events.map((e) => JSON.stringify(e)).join("\n")), binary.executable);
});

test("Cargo selection fails on absent, ambiguous or relative executable paths", () => {
  for (const events of [
    [],
    [binary, binary],
    [{ ...binary, executable: null }],
    [{ ...binary, executable: "stale/kipivo-core" }],
  ]) {
    assert.throws(
      () => coreExecutable(events.map((e) => JSON.stringify(e)).join("\n")),
      /exactly one absolute/,
    );
  }
});

test.skipIf(process.platform !== "darwin")(
  "the core task copies this Cargo build even with a stale default output",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "kipivo-core-build-"));
    try {
      const cwd = join(root, "apps", "desktop");
      const target = resolveDesktopTarget();
      const opposite = resolveDesktopTarget("darwin", target.arch === "arm64" ? "x64" : "arm64");
      const env = {
        ...process.env,
        CARGO_NET_OFFLINE: "true",
        CARGO_TARGET_DIR: join(root, "alternate target"),
        CARGO_BUILD_TARGET: opposite.rustTriple,
      };
      await mkdir(cwd, { recursive: true });
      await mkdir(join(root, "src"));
      await mkdir(join(root, "target/release"), { recursive: true });
      await writeFile(join(root, "target/release/kipivo-core"), "stale");
      await writeFile(
        join(root, "Cargo.toml"),
        `[package]\nname = "kipivo-core"\nversion = "${helperVersions["kipivo-core"]}"\nedition = "2024"\n`,
      );
      await writeFile(
        join(root, "src/main.rs"),
        'fn main() { println!("kipivo-core {}", env!("CARGO_PKG_VERSION")); }\n',
      );
      runCargo(["generate-lockfile"], { cwd: root, env });
      const task = fileURLToPath(new URL("../core.mjs", import.meta.url));
      execFileSync(process.execPath, [task], { cwd, env });
      const helper = join(cwd, ".cache/runtime/kipivo-core");
      const artifact = join(env.CARGO_TARGET_DIR, target.rustTriple, "release", "kipivo-core");
      assert.deepEqual(await readFile(helper), await readFile(artifact));
      assert.throws(() => verifyArchitecture(helper, opposite), /requires Mach-O/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
  30000,
);
