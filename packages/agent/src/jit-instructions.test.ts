import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished, test } from "vitest";
import { JitInstructionsTracker } from "./jit-instructions.js";
import { projectTools } from "./tools.js";

test("JitInstructionsTracker loads nested AGENTS.md from shallowest to deepest, deduplicates, and reconciles after compaction", async () => {
  const files = new Map<string, string>([
    ["AGENTS.md", "Root guidance"],
    ["packages/agent/AGENTS.md", "Agent package rules"],
  ]);
  const tracker = new JitInstructionsTracker({
    readFile: async (path) => {
      const hit = files.get(path);
      if (hit === undefined) throw new Error("ENOENT");
      return hit;
    },
  });

  const first = await tracker.collectForPath("packages/agent/src/tools.ts");
  assert.ok(first);
  assert.ok(first.indexOf("Root guidance") < first.indexOf("Agent package rules"));
  // Already disclosed in this window.
  assert.equal(await tracker.collectForPath("packages/agent/src/kernel.ts"), undefined);

  // If compaction drops the earlier tool result, guidance can be loaded again.
  tracker.reconcileAfterCompact([{ content: "summary without guidance blocks" }]);
  const reloaded = await tracker.collectForPath("packages/agent/src/kernel.ts");
  assert.ok(reloaded?.includes("Root guidance") && reloaded.includes("Agent package rules"));
});

test("JitInstructionsTracker respects per-file and total byte budgets without splitting UTF-8", async () => {
  const files = new Map<string, string>([
    ["AGENTS.md", "中".repeat(40)],
    ["sub/AGENTS.md", "More rules"],
  ]);
  const tracker = new JitInstructionsTracker({
    readFile: async (path) => {
      const hit = files.get(path);
      if (hit === undefined) throw new Error("ENOENT");
      return hit;
    },
    maxFileBytes: 18,
    maxTotalBytes: 18,
  });

  const result = await tracker.collectForPath("sub/file.ts");
  assert.ok(result);
  assert.ok(!result.includes("\uFFFD"));
  assert.ok(result.includes("truncated by automatic instruction budget"));
  assert.ok(result.includes("omitted due to automatic instruction budget"));
});

test("projectTools attaches JIT subdirectory AGENTS.md on file reads and rejects out-of-root symlinks", async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), "kipivo-jit-")));
  onTestFinished(() => rm(base, { recursive: true, force: true }));
  const root = join(base, "project");
  const outside = join(base, "outside-agents.md");
  await mkdir(join(root, "pkg", "nested"), { recursive: true });
  await writeFile(outside, "SECRET OUTSIDE INSTRUCTIONS");
  await writeFile(join(root, "pkg", "AGENTS.md"), "Use strict TypeScript in pkg.");
  await writeFile(join(root, "pkg", "nested", "code.ts"), "export const x = 1;\n");
  if (process.platform !== "win32") {
    await symlink(outside, join(root, "pkg", "nested", "AGENTS.md"));
  }

  const tools = projectTools(root, "readOnly");
  const read = tools.find((tool) => tool.name === "read");
  assert.ok(read);

  const first = await read.execute("c1", { path: "pkg/nested/code.ts" });
  const text1 = first.content[0]?.type === "text" ? first.content[0].text : "";
  assert.ok(text1.includes("export const x = 1;"));
  assert.ok(text1.includes("Use strict TypeScript in pkg."));
  assert.ok(!text1.includes("SECRET OUTSIDE INSTRUCTIONS"));

  // Second read in the same subtree should not repeat already-disclosed guidance.
  const second = await read.execute("c2", { path: "pkg/nested/code.ts" });
  const text2 = second.content[0]?.type === "text" ? second.content[0].text : "";
  assert.equal(text2, "export const x = 1;\n");
});
