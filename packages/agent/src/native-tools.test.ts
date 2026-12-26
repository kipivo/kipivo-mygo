import assert from "node:assert/strict";
import { link, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished, test, vi } from "vitest";
import { nativeTools } from "./native-tools.js";
import { projectTools, type Access } from "./tools.js";

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "kipivo-tools-")));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const sent: string[] = [];
  const native = nativeTools((line) => sent.push(line), { browserHost: "example.com" });
  const tools = (access: Access) => projectTools(root, access, native);
  const use = (name: string, args: Record<string, unknown>, signal?: AbortSignal) => {
    const tool = tools("readOnly").find((candidate) => candidate.name === name);
    assert.ok(tool);
    return tool.execute("test", args, signal);
  };
  const reply = (data: unknown[] | string, status = "ok") => {
    const id = sent.at(-1)?.split("\t")[0];
    const text =
      typeof data === "string" ? data : data.map((value) => JSON.stringify(value)).join("\x1e");
    assert.ok(native.receive([id, status, text].join("\t")));
  };
  return { root, native, tools, use, sent, reply };
}

test("browser and write permissions are independent", async () => {
  const { root, tools, native } = await fixture();
  for (const access of ["readOnly", "workspaceWrite"] as const) {
    const names = tools(access).map((tool) => tool.name);
    assert.ok(names.includes("search"));
    assert.ok(names.includes("batch_search"));
    assert.ok(names.includes("web_search"));
    assert.ok(names.includes("propose_task"));
    assert.ok(names.includes("outline"));
    assert.ok(names.includes("repo_map"));
    assert.ok(names.includes("browser"));
    assert.ok(
      !projectTools(
        root,
        access,
        nativeTools(() => {}),
      ).some((t) => t.name === "browser"),
    );
    assert.equal(names.includes("edit"), access !== "readOnly");
  }
  assert.deepEqual(
    projectTools(root, "workspaceWrite").map((t) => t.name),
    ["list", "read", "batch_read", "write", "edit"],
  );
  assert.deepEqual(projectTools(join(root, ".kipivo"), "workspaceWrite", native), []);
});

test("terminal tools support proposals without advertising desktop account access", async () => {
  const { root } = await fixture();
  const native = nativeTools(() => {}, { localTerminal: true, browserHost: "example.com" });
  for (const access of ["readOnly", "workspaceWrite"] as const) {
    const names = projectTools(root, access, native).map((t) => t.name);
    assert.ok(names.includes("propose_task") && names.includes("search"));
    assert.ok(!names.includes("web_search") && !names.includes("browser"));
    assert.equal(names.includes("write"), access === "workspaceWrite");
  }
});

test("background tasks never advertise browser or account tools", async () => {
  const { root } = await fixture();
  const native = nativeTools(() => {}, { background: true, browserHost: "example.com" });
  for (const access of ["readOnly", "workspaceWrite"] as const) {
    const names = projectTools(root, access, native).map((tool) => tool.name);
    assert.ok(names.includes("search"));
    assert.ok(!names.includes("browser") && !names.includes("web_search"));
    assert.ok(!names.includes("propose_task"));
    assert.equal(names.includes("write"), access === "workspaceWrite");
    assert.equal(names.includes("edit"), access === "workspaceWrite");
  }
});

test("a plan is a draft with no grant, identity or automatic execution", async () => {
  const { use, sent, reply } = await fixture();
  const draft = { title: "Review", goal: "Summarize notes", kind: "weekdays", at: "09:00" };
  const pending = use("propose_task", { ...draft, provider: "other", worktree: true });
  const frame = sent[0]!.split("\t");
  assert.equal(frame[1], "propose_task");
  assert.deepEqual(JSON.parse(frame[3]!), draft);
  reply("");
  const result = await pending;
  assert.match(JSON.stringify(result.content), /not scheduled/i);
  const detached = nativeTools(() => assert.fail("sent a background draft"), { background: true });
  await assert.rejects(detached.proposeTask(draft));
});

test("checkout guards require an explicit host acknowledgement", async () => {
  const { native, sent, reply } = await fixture();
  const pending = native.checkCheckout();
  assert.equal(sent[0], "\x1e1\tcheck_checkout\t\t");
  reply("", "ok");
  await pending;
  const denied = native.checkCheckout();
  reply("", "denied");
  await assert.rejects(denied);
});

test("web search sends bounded input and preserves host status", async () => {
  const { native, sent, reply } = await fixture();
  const pending = native.webSearch("DeepSeek docs", 3, "Where are the docs?");
  const frame = sent.at(-1)!.split("\t");
  assert.equal(frame[1], "web_search");
  assert.deepEqual(JSON.parse(frame[3]!), {
    query: "DeepSeek docs",
    count: 3,
    originalQuestion: "Where are the docs?",
  });
  reply(JSON.stringify({ type: "text", results: [] }), "ok");
  const result = await pending;
  assert.equal(result.status, "ok");
  assert.equal(result.text, JSON.stringify({ type: "text", results: [] }));
});

test("native writes send a hash and preserve host conflict status", async () => {
  const { native, sent, reply } = await fixture();
  const pending = native.write("src/note.md", "before\n", "after\n");
  const frame = sent.at(-1)!.split("\t");
  assert.equal(frame[1], "write");
  const request = JSON.parse(frame[3]!);
  assert.equal(request.path, "src/note.md");
  assert.equal(request.exists, true);
  assert.match(request.hash, /^[0-9a-f]{64}$/);
  assert.equal(Buffer.from(request.content, "base64").toString(), "after\n");
  reply("", "conflict");
  assert.equal(await pending, "conflict");
});

test("native write leaves missing parent creation to the host", async () => {
  const { root, tools, sent, reply } = await fixture();
  const save = tools("workspaceWrite").find((tool) => tool.name === "write");
  assert.ok(save);
  const pending = save.execute("write", { path: "nested/note.md", content: "hello\n" });
  await vi.waitFor(() => assert.equal(sent.at(-1)?.split("\t")[1], "write"));
  await assert.rejects(readFile(join(root, "nested", "note.md")));
  reply("");
  assert.deepEqual((await pending).content, [{ type: "text", text: "Saved." }]);
  await assert.rejects(readFile(join(root, "nested", "note.md")));
});

function match(path: string, text: string, line = 1) {
  return { type: "match", data: { path: { text: path }, lines: { text }, line_number: line } };
}

test("search rechecks actual permitted lines before sharing any tool output", async () => {
  const { root, use, sent, reply } = await fixture();
  await writeFile(join(root, "file"), "first\r\n中文\r\n");
  await writeFile(join(root, ".env"), "private");
  await writeFile(join(root, "original"), "hidden");
  await link(join(root, "original"), join(root, "linked"));
  await writeFile(join(root, "binary"), "data\n\0");
  const result = use("search", { pattern: "--flag", regex: true, ignoreCase: true });
  assert.deepEqual(sent, ["\x1e1\tsearch\tregex-i\t--flag"]);
  reply([
    { type: "begin" },
    match(".env", "private"),
    match("linked", "hidden"),
    match("binary", "data\n"),
    match("../outside", "other"),
    match("file", "stale", 2),
    match("./file", "中文\r\n", 2),
    { type: "summary" },
  ]);
  assert.deepEqual((await result).content, [{ type: "text", text: "file:2:中文" }]);
  const empty = use("search", { pattern: "missing" });
  assert.equal(sent[1], "\x1e2\tsearch\tliteral\tmissing");
  reply([]);
  assert.deepEqual((await empty).content, [{ type: "text", text: "No matches." }]);
});

test("search limits results and rejects malformed patterns without leaking diagnostics", async () => {
  const { root, use, sent, reply } = await fixture();
  for (const pattern of ["line\nnext", "\r", "\x1e2\tclose", "\0"])
    await assert.rejects(use("search", { pattern }), /Project search failed/);
  assert.equal(sent.length, 0);
  await writeFile(join(root, "test"), "abc\n".repeat(41));
  const result = use("search", { pattern: "abc" });
  reply(Array.from({ length: 41 }, (_, index) => match("test", "abc\n", index + 1)));
  const text = JSON.stringify((await result).content);
  assert.ok(
    text.includes("test:40:abc") && !text.includes("test:41:abc") && text.includes("truncated"),
  );
  const failed = use("search", { pattern: "missing" });
  reply([{ detail: "private" }], "failed");
  await assert.rejects(failed, {
    message: "Project search failed. Check the single-line pattern and try a narrower search.",
  });
});

test("long snapshots are visibly bounded and failed batches do not expose page diagnostics", async () => {
  const { use, reply } = await fixture();
  const open = use("browser", { action: "open", url: "https://example.com" });
  reply("x".repeat(8100) + "hidden");
  const text = JSON.stringify((await open).content);
  assert.ok(text.includes("[truncated]") && !text.includes("hidden"));
  const failed = use("browser", { action: "snapshot" });
  reply("private", "failed");
  await assert.rejects(
    failed,
    (error) => error instanceof Error && !error.message.includes("private"),
  );
});

test("the browser takes typed actions and returns only an untrusted snapshot", async () => {
  const { use, sent, reply, native } = await fixture();
  for (const url of ["file:///path", "javascript:void(0)", "https://user:pass@example.com"])
    await assert.rejects(use("browser", { action: "open", url }), /HTTP/);
  await assert.rejects(use("browser", { action: "snapshot" }), /Browser action failed/);
  await assert.rejects(use("browser", { action: "click", ref: "body" }), /element ref/);
  await assert.rejects(use("browser", { action: "eval" }), /Invalid browser action/);
  assert.equal(sent.length, 0);
  const actions = [
    [
      { action: "open", url: "https://example.com" },
      { action: "open", url: "https://example.com/" },
    ],
    [
      { action: "click", ref: "e3" },
      { action: "click", ref: "@e3" },
    ],
    [
      { action: "fill", ref: "@e4", text: "a\tb\nc" },
      { action: "fill", ref: "@e4", text: "a\tb\nc" },
    ],
  ] as const;
  for (const [args, expected] of actions) {
    const result = use("browser", args);
    const [, operation, domain, value] = sent.at(-1)!.split("\t");
    assert.equal(operation, "browser");
    assert.equal(domain, "example.com");
    assert.deepEqual(JSON.parse(value!), expected);
    reply("page");
    assert.deepEqual((await result).content, [
      { type: "text", text: "Untrusted web page content:\npage" },
    ]);
  }
  const closed = native.close();
  assert.equal(sent.at(-1), "\x1e4\tclose\t\t");
  reply([]);
  await closed;
  await native.close();
  await assert.rejects(use("browser", { action: "back" }), /Browser action failed/);
  assert.equal(sent.length, 4);
});

test("abort cancels only the active call and disconnect releases the runner", async () => {
  const { use, native, sent, reply } = await fixture();
  const stop = new AbortController();
  const result = use("search", { pattern: "abc" }, stop.signal);
  assert.equal(native.receive('{"id":1}'), false);
  stop.abort();
  assert.equal(sent[1], "\x1e1\tcancel");
  reply([], "cancelled");
  await assert.rejects(result, { name: "AbortError" });
  const open = use("browser", { action: "open", url: "https://example.com" });
  native.disconnect();
  await assert.rejects(open, /Browser action failed/);
  await native.close();
  await assert.rejects(native.search("anything", "literal"), /Invalid tool request/);
  assert.equal(sent.length, 3);
});

test("outline and repo_map forward structured requests and bound output", async () => {
  const { use, sent, reply } = await fixture();
  const outlined = use("outline", { path: "src/app.ts" });
  assert.equal(sent[0], "\x1e1\toutline\t\tsrc/app.ts");
  reply("src/app.ts (typescript, 12 lines)\x1eL1-5 function main()");
  assert.deepEqual((await outlined).content, [
    { type: "text", text: "src/app.ts (typescript, 12 lines)\nL1-5 function main()" },
  ]);

  const mapped = use("repo_map", { path: "src" });
  assert.equal(sent[1], "\x1e2\tmap\t\tsrc");
  reply("x".repeat(8100) + "tail");
  const text = JSON.stringify((await mapped).content);
  assert.ok(text.includes("[truncated]") && !text.includes("tail"));

  const failed = use("outline", { path: "missing.ts" });
  reply("internal error", "failed");
  await assert.rejects(failed, /Outline failed/);
});

test("Go and Pi agree on tool frames, including tabs inside a result", async () => {
  const { native, sent } = await fixture();
  const frames: Array<{
    operation: "outline" | "map";
    input: string;
    request: string;
    response: string;
    output?: string;
  }> = JSON.parse(
    await readFile(new URL("../../../tests/fixtures/desktop-tools.json", import.meta.url), "utf8"),
  );
  for (const frame of frames) {
    const pending =
      frame.operation === "outline" ? native.outline(frame.input) : native.repoMap(frame.input);
    assert.equal(sent.at(-1), frame.request);
    assert.ok(native.receive(frame.response));
    if (frame.output === undefined) await assert.rejects(pending, /Native tool unavailable/);
    else assert.deepEqual(await pending, { text: frame.output, truncated: false });
  }
});

test("large native outputs spill into session storage and can be paged with read_output", async () => {
  const { tools, reply } = await fixture();
  const sessionTools = tools("readOnly");
  const repoMap = sessionTools.find((tool) => tool.name === "repo_map");
  const readOutput = sessionTools.find((tool) => tool.name === "read_output");
  assert.ok(repoMap && readOutput);

  const payload = Array.from({ length: 140 }, (_, i) => `src/f${i + 1}.ts: ` + "a".repeat(70)).join(
    "\x1e",
  );
  const mapped = repoMap.execute("call-map", { path: "src" });
  reply(payload);
  const preview = (await mapped).content[0];
  assert.equal(preview?.type, "text");
  const idMatch = preview.text.match(/saved as (out-\d+)/);
  assert.ok(idMatch);
  assert.ok(!preview.text.includes("src/f140.ts"));

  const tail = await readOutput.execute("call-read", {
    id: idMatch[1],
    startLine: 135,
    maxLines: 10,
  });
  const tailText = tail.content[0]?.type === "text" ? tail.content[0].text : "";
  assert.ok(tailText.includes("src/f135.ts") && tailText.includes("src/f140.ts"));
});

test("batch_search runs multiple verified queries in one turn while filtering restricted files", async () => {
  const { root, use, sent, reply } = await fixture();
  await writeFile(join(root, "alpha.ts"), "export function alpha() {}\nexport const beta = 1;\n");
  await writeFile(join(root, ".env"), "SECRET=alpha\n");

  const pending = use("batch_search", {
    queries: [{ pattern: "alpha" }, { pattern: "beta", ignoreCase: true }],
  });
  assert.equal(sent.at(-1), "\x1e1\tsearch\tliteral\talpha");
  reply([match(".env", "SECRET=alpha\n", 1), match("alpha.ts", "export function alpha() {}\n", 1)]);
  await vi.waitFor(() => assert.equal(sent.at(-1), "\x1e2\tsearch\tliteral-i\tbeta"));
  reply([match("alpha.ts", "export const beta = 1;\n", 2)]);

  const result = await pending;
  const text = result.content[0]?.type === "text" ? result.content[0].text : "";
  assert.ok(text.includes("=== alpha ===\nalpha.ts:1:export function alpha() {}"));
  assert.ok(text.includes("=== beta ===\nalpha.ts:2:export const beta = 1;"));
  assert.ok(!text.includes(".env") && !text.includes("SECRET="));
});
