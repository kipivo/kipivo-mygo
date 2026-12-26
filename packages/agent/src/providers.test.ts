import assert from "node:assert/strict";
import { once } from "node:events";
import { chmod, lstat, mkdtemp, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished, test } from "vitest";
import { connectionFor, settings } from "./providers.js";
import { endpoint, stream } from "./test-support/server.js";

async function workspace() {
  const base = await mkdtemp(join(tmpdir(), "kipivo-profile-"));
  onTestFinished(() => rm(base, { recursive: true, force: true }));
  return base;
}

const list = { type: "list" };
const save = {
  type: "save",
  name: "Example",
  model: "sample",
  baseUrl: "https://model.example.test/v1",
  apiKey: "synthetic",
  contextWindow: 32768,
};

test("the store separates app profiles, masks credentials, and requires a fresh key when the URL changes", async () => {
  const home = await workspace();
  const root = join(home, ".kipivo-dev");
  const prod = join(home, ".kipivo");
  assert.deepEqual(await settings(root, list), []);
  const [first] = await settings(root, save);
  assert.ok(first && first.hasKey && !("apiKey" in first));
  assert.deepEqual(await settings(prod, list), []);
  if (process.platform !== "win32") {
    assert.equal((await lstat(root)).mode & 0o777, 0o700);
    assert.equal((await lstat(join(root, "providers.json"))).mode & 0o777, 0o600);
  }
  const edit = { ...save, id: first.id, apiKey: null, model: "second" };
  await assert.rejects(settings(root, { ...edit, baseUrl: "https://another.example.test" }));
  assert.deepEqual(await settings(root, list), [first]);
  const [updated] = await settings(root, edit);
  assert.ok(updated?.hasKey && updated.id !== first.id);
  await assert.rejects(connectionFor(root, first.id));
  assert.equal((await connectionFor(root, updated.id)).model.id, "second");
  assert.deepEqual(await settings(root, { type: "remove", id: updated.id }), []);
  await assert.rejects(connectionFor(root, updated.id));
});

test("only local HTTP or HTTPS model endpoints, valid bounds and saved provider IDs are accepted", async () => {
  const root = await workspace();
  for (const patch of [
    { baseUrl: "http://example.test/v1" },
    { baseUrl: "file:///project" },
    { baseUrl: "https://user@example.test/v1" },
    { baseUrl: "https://example.test/v1?query=data" },
    { apiKey: null },
    { name: " " },
    { model: "a\nb" },
    { apiKey: "invalid\nvalue" },
    { contextWindow: 16 },
    { id: "missing" },
  ])
    await assert.rejects(settings(root, { ...save, ...patch }));
  const [local] = await settings(root, {
    ...save,
    baseUrl: "http://127.0.0.1:1234/v1/",
    apiKey: null,
  });
  assert.ok(local && !local.hasKey);
  assert.equal(local.baseUrl, "http://127.0.0.1:1234/v1");
});

test.skipIf(process.platform === "win32")(
  "provider storage rejects unsafe profiles, links and permissive files",
  async () => {
    const home = await workspace();
    const other = join(home, "other");
    await symlink(home, other);
    await assert.rejects(settings(other, save));
    const file = join(home, "providers.json");
    await writeFile(file, "[]", { mode: 0o600 });
    await chmod(file, 0o644);
    await assert.rejects(settings(home, list));
    await rm(file);
    await symlink("missing", file);
    await assert.rejects(settings(home, save));
  },
);

test("concurrent saves keep every provider under the cross-process lock", async () => {
  const root = await workspace();
  const inputs = Array.from({ length: 12 }, (_, index) => ({
    ...save,
    name: `Provider ${index}`,
  }));
  await Promise.all(inputs.map((input) => settings(root, input)));
  const stored = await settings(root, list);
  assert.equal(stored.length, inputs.length);
  assert.deepEqual(
    stored.map((item) => item.name).sort(),
    inputs.map((input) => input.name).sort(),
  );
});

test("a stale provider lock is cleared instead of blocking saves", async () => {
  const root = await workspace();
  const lock = join(root, ".providers.lock");
  await writeFile(lock, "", { mode: 0o600 });
  const past = new Date(Date.now() - 20_000);
  await utimes(lock, past, past);
  const [saved] = await settings(root, save);
  assert.ok(saved?.hasKey);
  assert.equal((await settings(root, list)).length, 1);
});

test("providers persist api protocol and reasoningEffort and support live connection probing", async () => {
  const root = await workspace();
  const config = await endpoint((_body, response) => {
    stream(response, ["OK"]);
  });

  const [saved] = await settings(root, {
    type: "save",
    name: "Responses Model",
    model: config.model,
    baseUrl: config.baseUrl,
    apiKey: config.apiKey,
    contextWindow: config.contextWindow,
    api: "openai-responses",
    reasoningEffort: "high",
  });
  assert.equal(saved?.api, "openai-responses");
  assert.equal(saved?.reasoningEffort, "high");

  const conn = await connectionFor(root, saved.id);
  assert.equal(conn.model.api, "openai-responses");
  assert.equal(conn.model.reasoning, true);

  // Probe using chat completions against the local mock server.
  const probe = await settings(root, {
    type: "test",
    name: "Local Probe",
    model: config.model,
    baseUrl: config.baseUrl,
    apiKey: config.apiKey,
    contextWindow: config.contextWindow,
    api: "openai-completions",
    reasoningEffort: "low",
  });
  assert.equal(probe.ok, true);
  assert.ok(probe.latencyMs >= 1);
});

test("providers support anthropic-messages and google-generative-ai protocols and reject unknown apis", async () => {
  const root = await workspace();
  await assert.rejects(settings(root, { ...save, api: "unknown-protocol" }));

  const server = createServer(async (request, response) => {
    for await (const _chunk of request) {
      // drain
    }
    if (request.url?.includes("/v1/messages")) {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(
        "event: message_start\ndata: " +
          JSON.stringify({
            type: "message_start",
            message: {
              id: "msg_1",
              type: "message",
              role: "assistant",
              model: "claude-test",
              content: [],
              stop_reason: null,
              usage: { input_tokens: 4, output_tokens: 1 },
            },
          }) +
          "\n\n",
      );
      response.write(
        "event: content_block_start\ndata: " +
          JSON.stringify({
            type: "content_block_start",
            index: 0,
            content_block: { type: "text", text: "" },
          }) +
          "\n\n",
      );
      response.write(
        "event: content_block_delta\ndata: " +
          JSON.stringify({
            type: "content_block_delta",
            index: 0,
            delta: { type: "text_delta", text: "OK" },
          }) +
          "\n\n",
      );
      response.write(
        "event: content_block_stop\ndata: " +
          JSON.stringify({ type: "content_block_stop", index: 0 }) +
          "\n\n",
      );
      response.write(
        "event: message_delta\ndata: " +
          JSON.stringify({
            type: "message_delta",
            delta: { stop_reason: "end_turn" },
            usage: { output_tokens: 2 },
          }) +
          "\n\n",
      );
      response.end(
        "event: message_stop\ndata: " + JSON.stringify({ type: "message_stop" }) + "\n\n",
      );
      return;
    }
    if (request.url?.includes("streamGenerateContent")) {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(
        "data: " +
          JSON.stringify({
            candidates: [
              {
                content: { role: "model", parts: [{ text: "OK" }] },
                finishReason: "STOP",
              },
            ],
            usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 2, totalTokenCount: 6 },
          }) +
          "\n\n",
      );
      return;
    }
    response.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const [anthropic] = await settings(root, {
    type: "save",
    name: "Claude Local",
    model: "claude-test",
    baseUrl,
    apiKey: "test-key",
    contextWindow: 200_000,
    api: "anthropic-messages",
    reasoningEffort: "medium",
  });
  assert.equal(anthropic?.api, "anthropic-messages");
  assert.equal((await connectionFor(root, anthropic.id)).model.api, "anthropic-messages");

  const [gemini] = await settings(root, {
    type: "save",
    name: "Gemini Local",
    model: "gemini-2.5-flash",
    baseUrl,
    apiKey: "test-key",
    contextWindow: 1_000_000,
    api: "google-generative-ai",
    reasoningEffort: "low",
  });
  assert.equal(gemini?.api, "google-generative-ai");
  assert.equal((await connectionFor(root, gemini.id)).model.api, "google-generative-ai");

  const anthropicProbe = await settings(root, {
    type: "test",
    name: "Claude Probe",
    model: "claude-test",
    baseUrl,
    apiKey: "test-key",
    contextWindow: 200_000,
    api: "anthropic-messages",
    reasoningEffort: "off",
  });
  assert.equal(anthropicProbe.ok, true);

  const geminiProbe = await settings(root, {
    type: "test",
    name: "Gemini Probe",
    model: "gemini-2.5-flash",
    baseUrl,
    apiKey: "test-key",
    contextWindow: 1_000_000,
    api: "google-generative-ai",
    reasoningEffort: "off",
  });
  assert.equal(geminiProbe.ok, true);
});

test("providers validate fallback chains, remap same-origin edits, and prune removed or cross-origin fallbacks", async () => {
  const root = await workspace();
  const [backup] = await settings(root, { ...save, name: "Backup", model: "backup-v1" });
  assert.ok(backup);

  // Unknown or duplicate fallback IDs are rejected.
  await assert.rejects(
    settings(root, {
      ...save,
      name: "Primary",
      fallbackIds: ["00000000-0000-4000-8000-000000000000"],
    }),
  );
  await assert.rejects(
    settings(root, {
      ...save,
      name: "Primary",
      fallbackIds: [backup.id, backup.id],
    }),
  );

  const [primary] = await settings(root, {
    ...save,
    name: "Primary",
    fallbackIds: [backup.id],
  });
  assert.deepEqual(primary?.fallbackIds, [backup.id]);
  const chain = await connectionFor(root, primary.id);
  assert.equal(chain.fallbacks.length, 1);
  assert.equal(chain.fallbacks[0]?.model.id, "backup-v1");
  const detached = await connectionFor(root, primary.id, { background: true });
  assert.equal(detached.model.id, chain.model.id);
  assert.deepEqual(detached.fallbacks, []);
  assert.equal(await chain.isCurrent(), true);

  // Editing backup on the same baseUrl rotates its ID and updates primary's fallback reference.
  const afterSameOriginEdit = await settings(root, {
    ...save,
    id: backup.id,
    name: "Backup",
    model: "backup-v2",
    apiKey: null,
  });
  const rotatedBackup = afterSameOriginEdit.find((item) => item.name === "Backup");
  const updatedPrimary = afterSameOriginEdit.find((item) => item.name === "Primary");
  assert.ok(rotatedBackup && rotatedBackup.id !== backup.id);
  assert.deepEqual(updatedPrimary?.fallbackIds, [rotatedBackup.id]);
  assert.equal(await chain.isCurrent(), false);
  assert.equal(await detached.isCurrent(), true);

  // Removing the backup profile prunes dangling fallbackIds automatically.
  const afterRemove = await settings(root, { type: "remove", id: rotatedBackup.id });
  assert.equal(afterRemove.length, 1);
  assert.equal(afterRemove[0]?.fallbackIds, undefined);
  await settings(root, { type: "remove", id: primary.id });
  assert.equal(await detached.isCurrent(), false);
});

test("a live selection tolerates unrelated edits but blocks a new credential or missing profile", async () => {
  const root = await workspace();
  const [first] = await settings(root, save);
  assert.ok(first);
  const selected = await connectionFor(root, first.id);
  await settings(root, { ...save, name: "Unrelated" });
  assert.equal(await selected.isCurrent(), true);
  await settings(root, { ...save, id: first.id, apiKey: "replaced-fixture" });
  assert.equal(await selected.isCurrent(), false);
});
