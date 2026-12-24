// Disposable ACP v1 peer. The Go test supplies a pinned Node shebang.
import { createInterface } from "node:readline";
const write = (packet) =>
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...packet }) + "\n");
const done = (id, result) => write({ id, result });
function update(update, sessionId = "one") {
  write({ method: "session/update", params: { sessionId, update } });
}
function message(text, sessionId) {
  update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } }, sessionId);
}

let turn = 0,
  pending,
  next = 100;
const waiting = new Map();
// Requests run on promise chains: awaiting them here would stop this loop from
// reading the responses it is waiting for.
const call = (method, params) =>
  new Promise((resolve, reject) => {
    const id = next++;
    waiting.set(id, { resolve, reject });
    write({ method, id, params });
  });

function finish(text) {
  message(text);
  if (pending !== undefined) done(pending, { stopReason: "end_turn" });
  pending = undefined;
}
function fail(why) {
  finish("fixture failure: " + why);
}

// The first turn proves the host answers only what the user approved: one
// permission request, then a write and a read through the client.
function firstTurn() {
  call("session/request_permission", {
    sessionId: "one",
    toolCall: { toolCallId: "t", title: "Write the fixture note", kind: "edit" },
    options: [
      { kind: "allow_once", name: "Allow once", optionId: "yes" },
      { kind: "reject_once", name: "Reject", optionId: "no" },
    ],
  })
    .then((res) => {
      if (res?.outcome?.outcome !== "selected" || res.outcome.optionId !== "yes")
        throw new Error("permission");
      return call("fs/write_text_file", {
        sessionId: "one",
        path: process.cwd() + "/acp-note.txt",
        content: "written by acp",
      });
    })
    .then(() =>
      call("fs/read_text_file", { sessionId: "one", path: process.cwd() + "/acp-note.txt" }),
    )
    .then((res) => {
      if (res?.content !== "written by acp") throw new Error("read");
      update({ sessionUpdate: "tool_call_update", toolCallId: "t", status: "completed" });
      message("Hello ");
      message("ACP");
      done(pending, { stopReason: "end_turn" });
      pending = undefined;
    })
    .catch((err) => fail(err.message));
}

// The tools turn uses the read, terminal and permission services end to end.
function toolsTurn() {
  let terminalId;
  call("fs/read_text_file", { sessionId: "one", path: process.cwd() + "/sample.txt" })
    .then((res) => {
      if (!res?.content?.includes("original fixture")) throw new Error("read");
      return call("terminal/create", {
        sessionId: "one",
        command: "/bin/sh",
        args: ["-c", "printf acp-terminal"],
        outputByteLimit: 4096,
      });
    })
    .then((res) => {
      terminalId = res?.terminalId;
      if (!terminalId) throw new Error("terminal");
      return call("terminal/wait_for_exit", { sessionId: "one", terminalId });
    })
    .then((res) => {
      if (res?.exitCode !== 0) throw new Error("exit");
      return call("terminal/output", { sessionId: "one", terminalId });
    })
    .then((res) => {
      if (!res?.output?.includes("acp-terminal")) throw new Error("output");
      return call("terminal/release", { sessionId: "one", terminalId });
    })
    .then(() => finish("tools ok"))
    .catch((err) => fail(err.message));
}

// Verify that approved terminal commands cannot read secrets outside the project root.
function sandboxTurn(secretPath) {
  let terminalId;
  call("terminal/create", {
    sessionId: "one",
    command: "/bin/cat",
    args: [secretPath],
    outputByteLimit: 4096,
  })
    .then((res) => {
      terminalId = res?.terminalId;
      if (!terminalId) throw new Error("terminal");
      return call("terminal/wait_for_exit", { sessionId: "one", terminalId });
    })
    .then((res) => {
      if (res?.exitCode === 0) throw new Error("sandbox-escape");
      return call("terminal/output", { sessionId: "one", terminalId });
    })
    .then((res) => {
      if (res?.output?.includes("OUTSIDE_SECRET_TOKEN")) throw new Error("secret-leaked");
      return call("terminal/release", { sessionId: "one", terminalId });
    })
    .then(() => finish("sandbox blocked"))
    .catch((err) => fail(err.message));
}

for await (const line of createInterface({ input: process.stdin })) {
  const { method, id, params, result, error } = JSON.parse(line);
  if (method === "initialize") {
    const caps = params.clientCapabilities ?? {};
    if (
      params.protocolVersion !== 1 ||
      caps.terminal !== true ||
      caps.fs?.readTextFile !== true ||
      caps.fs?.writeTextFile !== true
    )
      process.exit(3);
    done(id, { protocolVersion: 1, agentCapabilities: {} });
  } else if (method === "session/new") {
    if (params.cwd !== process.cwd() || params.mcpServers.length) process.exit(3);
    done(id, { sessionId: "one" });
  } else if (method === "session/prompt") {
    if (
      params.sessionId !== "one" ||
      params.prompt.length !== 1 ||
      params.prompt[0].type !== "text"
    )
      process.exit(4);
    const request = params.prompt[0].text;
    if (request.endsWith("fixture-die")) {
      message("incomplete fixture");
      process.stdout.write("", () => process.exit(6));
      continue;
    }
    if (request.endsWith("fixture-restore")) {
      if (!request.includes("Assistant: Hello ACP") || request.includes("incomplete fixture"))
        process.exit(7);
      message("resumed");
      done(id, { stopReason: "end_turn" });
      continue;
    }
    if (request.endsWith("fixture-stall")) {
      message("stalling");
      continue;
    }
    if (request.endsWith("fixture-tools")) {
      pending = id;
      toolsTurn();
      continue;
    }
    if (request.startsWith("fixture-sandbox:")) {
      pending = id;
      sandboxTurn(request.slice("fixture-sandbox:".length));
      continue;
    }
    turn++;
    pending = id;
    if (turn === 1) {
      message("wrong session", "other");
      update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "private" } });
      update({
        sessionUpdate: "tool_call",
        toolCallId: "t",
        title: "private",
        status: "in_progress",
      });
      firstTurn();
    } else if (turn === 2) {
      message("interrupt");
    } else {
      message("after cancel");
      done(id, { stopReason: "end_turn" });
      pending = undefined;
    }
  } else if (method === "session/cancel") {
    if (pending === undefined) continue;
    done(pending, { stopReason: "cancelled" });
    pending = undefined;
  } else if (!method) {
    const waitingFor = waiting.get(id);
    if (!waitingFor) continue;
    waiting.delete(id);
    if (error) waitingFor.reject(new Error(error.message ?? "request failed"));
    else waitingFor.resolve(result);
  }
}
