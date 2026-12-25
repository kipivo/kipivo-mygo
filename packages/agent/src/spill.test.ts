import assert from "node:assert/strict";
import { test } from "vitest";
import { formatReadOutput, formatToolOutput, OutputStore, readOutputTool } from "./spill.js";

test("formatToolOutput spills oversized text into OutputStore and supports paginated read_output", async () => {
  const store = new OutputStore();
  const lines = Array.from({ length: 120 }, (_, i) => `match-${i + 1}: ` + "x".repeat(80));
  const full = lines.join("\n");
  const preview = formatToolOutput({ store, tool: "search", text: full });
  assert.ok(preview.includes("[truncated]"));
  assert.ok(preview.includes("saved as out-1"));
  assert.ok(!preview.includes("match-120"));

  const tool = readOutputTool(store);
  const page = await tool.execute("call-1", { id: "out-1", startLine: 115, maxLines: 10 });
  const text = page.content[0]?.type === "text" ? page.content[0].text : "";
  assert.ok(text.includes("match-115:") && text.includes("match-120:"));
  assert.ok(!text.includes("[truncated"));
});

test("OutputStore evicts oldest entries under limits and falls back to head/tail cut when oversized", () => {
  const store = new OutputStore({ maxEntries: 2, maxTotalChars: 20_000, maxEntryChars: 10_000 });
  const a = formatToolOutput({ store, tool: "search", text: "a".repeat(8_500) });
  const b = formatToolOutput({ store, tool: "search", text: "b".repeat(8_500) });
  const c = formatToolOutput({ store, tool: "search", text: "c".repeat(8_500) });
  assert.ok(a.includes("out-1") && b.includes("out-2") && c.includes("out-3"));
  assert.throws(() => store.read({ id: "out-1" }), /not found or evicted/);
  assert.throws(() => store.read({ id: "../etc/passwd" }), /Invalid output id/);
  assert.ok(store.read({ id: "out-3", startLine: 1 }).startsWith("c"));

  const huge = "HEAD-" + "m".repeat(12_000) + "-TAIL";
  const cut = formatToolOutput({ store, tool: "map", text: huge, limit: 1000 });
  assert.ok(cut.startsWith("HEAD-") && cut.endsWith("-TAIL"));
  assert.ok(cut.includes("[truncated;"));
});

test("formatReadOutput reports exact line continuation hints when truncating files", () => {
  const file = Array.from({ length: 200 }, (_, i) => `line-${i + 1}: ` + "y".repeat(60)).join("\n");
  const page1 = formatReadOutput(file, { startLine: 1, limit: 1000 });
  const match = page1.match(/truncated at line (\d+) of 200; call read with startLine: (\d+)/);
  assert.ok(match);
  const nextLine = Number(match[2]);
  assert.equal(nextLine, Number(match[1]) + 1);
  const page2 = formatReadOutput(file, { startLine: nextLine, limit: 1000 });
  assert.ok(page2.startsWith(`line-${nextLine}:`));
});
