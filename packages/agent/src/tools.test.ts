import assert from "node:assert/strict";
import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { onTestFinished, test } from "vitest";
import rules from "./test-support/rules.json" with { type: "json" };
import { projectTools } from "./tools.js";

async function project() {
  const base = await realpath(await mkdtemp(join(tmpdir(), "kipivo-fixture-")));
  onTestFinished(() => rm(base, { recursive: true, force: true }));
  const root = join(base, "project");
  await mkdir(root);
  const tools: AgentTool[] = projectTools(root, "workspaceWrite");
  function use(name: string, args: Record<string, unknown>, signal?: AbortSignal) {
    const tool = tools.find((item) => item.name === name);
    assert.ok(tool);
    return tool.execute("call", args, signal);
  }
  return { base, root, use };
}

test("project tools reject traversal, linked entries, private paths, and binary data", async () => {
  const { root, base, use } = await project();
  assert.deepEqual(projectTools(join(root, ".kipivo-dev", "sessions"), "workspaceWrite"), []);
  const outside = join(base, "outside");
  await writeFile(outside, "unchanged");
  await link(outside, join(root, "linked"));
  await writeFile(join(root, ".env"), "private");
  await writeFile(join(root, "image"), new Uint8Array([0, 2, 3]));
  await assert.rejects(use("read", { path: "image" }));
  const paths = [
    "../outside",
    outside,
    "linked",
    ...rules.sensitivePaths.blockedNames,
    ...rules.sensitivePaths.blockedEnvExamples,
    ...rules.sensitivePaths.blockedExtensions.map((ext) => `sample.${ext}`),
    ".git/config",
    ".kipivo/providers.json",
    ".kipivo-dev/sessions/file",
    "..\\outside",
    "./../outside",
    "C:\\other",
  ];
  if (process.platform !== "win32") {
    await symlink(outside, join(root, "link"));
    await symlink(base, join(root, "link-dir"));
    paths.push("link", "link-dir/outside");
  }
  for (const path of paths) {
    await assert.rejects(use("read", { path }));
    await assert.rejects(use("write", { path, content: "wrong" }));
  }
  assert.equal(await readFile(outside, "utf8"), "unchanged");
  assert.equal(await readFile(join(root, ".env"), "utf8"), "private");
  assert.ok(!JSON.stringify(await use("list", { path: "." })).includes(".env"));
  assert.deepEqual(
    projectTools(root, "readOnly").map((t) => t.name),
    ["list", "read", "batch_read"],
  );
});

test("replacing a project during a turn invalidates file access", async () => {
  const { root, use } = await project();
  await rename(root, root + "-old");
  await mkdir(root);
  await writeFile(join(root, "sample"), "new directory");
  await assert.rejects(use("read", { path: "sample" }));
  await assert.rejects(use("batch_read", { items: [{ path: "sample" }] }));
  await assert.rejects(use("write", { path: "sample", content: "wrong directory" }));
  await assert.rejects(use("list", { path: "." }));
  assert.equal(await readFile(join(root, "sample"), "utf8"), "new directory");
});

test("edits require one match, preserve literal replacements, and stop before writing", async () => {
  const { root, use } = await project();
  const path = "sub/example";
  await use("write", { path, content: "a+a" });
  await use("edit", { path, before: "a", after: "b" });
  await assert.rejects(use("write", { path, content: "ignored" }, AbortSignal.abort()));
  assert.equal(await readFile(join(root, path), "utf8"), "a+a");
  await use("edit", { path, before: "+", after: "$&" });
  assert.equal(await readFile(join(root, path), "utf8"), "a$&a");
});

test("batch_read slices multiple files, isolates blocked or missing paths, and deduplicates JIT guidance", async () => {
  const { root, use } = await project();
  await mkdir(join(root, "pkg"), { recursive: true });
  await writeFile(join(root, "pkg", "AGENTS.md"), "Follow pkg rules.");
  await writeFile(join(root, "pkg", "a.ts"), "line1\nline2\nline3\nline4");
  await writeFile(join(root, "pkg", "b.ts"), "beta1\nbeta2");
  await writeFile(join(root, ".env"), "PRIVATE=1");

  const result = await use("batch_read", {
    items: [
      { path: "pkg/a.ts", startLine: 2, maxLines: 2 },
      { path: ".env" },
      { path: "pkg/missing.ts" },
      { path: "pkg/b.ts" },
    ],
  });
  const text = result.content[0]?.type === "text" ? result.content[0].text : "";
  assert.ok(text.includes("=== pkg/a.ts (from line 2) ===\nline2\nline3"));
  assert.ok(!text.includes("line1") && !text.includes("line4"));
  assert.ok(text.includes("=== .env ===\n[file unavailable or restricted]"));
  assert.ok(!text.includes("PRIVATE=1"));
  assert.ok(text.includes("=== pkg/missing.ts ===\n[file unavailable or restricted]"));
  assert.ok(text.includes("=== pkg/b.ts (from line 1) ===\nbeta1\nbeta2"));
  assert.equal(text.split("Follow pkg rules.").length - 1, 1);
});
