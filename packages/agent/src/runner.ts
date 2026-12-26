import { realpathSync } from "node:fs";
import { createInterface } from "node:readline";
import { createKernel, KernelFailure, type Failure, type Update } from "./kernel.js";
import { nativeTools } from "./native-tools.js";
import { connectionFor, settings } from "./providers.js";

const maxPromptChars = 16_000;
const maxInstructionsChars = 4_000;

declare const __KIPIVO_AGENT_VERSION__: string | undefined;
const agentVersion =
  typeof __KIPIVO_AGENT_VERSION__ === "string" ? __KIPIVO_AGENT_VERSION__ : "0.2.0";

type IncomingCommand =
  | { id: number; type: "abort" }
  | { id: number; type: "compact" }
  | { id: number; type: "prompt"; text: string; provider: string; instructions: string };

function hasControlChars(value: string) {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if ((code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function parseInstructions(raw: unknown): string {
  if (raw === undefined) return "";
  if (typeof raw !== "string" || [...raw].length > maxInstructionsChars || hasControlChars(raw)) {
    throw new Error();
  }
  return raw.trim();
}

function parseIncomingCommand(line: string): IncomingCommand {
  const command: unknown = JSON.parse(line);
  if (
    !command ||
    typeof command !== "object" ||
    !("id" in command) ||
    !("type" in command) ||
    typeof command.id !== "number" ||
    !Number.isSafeInteger(command.id) ||
    command.id <= 0
  ) {
    throw new Error();
  }
  const { type, id } = command;
  if (type === "abort" || type === "compact") return { id, type };
  if (
    type === "prompt" &&
    "text" in command &&
    typeof command.text === "string" &&
    command.text.trim() &&
    [...command.text].length <= maxPromptChars &&
    "provider" in command &&
    typeof command.provider === "string"
  ) {
    const rawInstructions = "instructions" in command ? command.instructions : undefined;
    return {
      id,
      type,
      text: command.text,
      provider: command.provider,
      instructions: parseInstructions(rawInstructions),
    };
  }
  throw new Error();
}

function stripProviderEnv() {
  // Provider SDKs also read custom headers, keys, organization IDs and debug
  // flags from the shell. This dedicated child only uses the selected profile.
  for (const name of Object.keys(process.env)) {
    if (/^(?:OPENAI|ANTHROPIC|GEMINI|GOOGLE|PI_CACHE)_/i.test(name)) delete process.env[name];
  }
}

function send(id: number, event: Update | { type: "done"; error?: Failure }) {
  process.stdout.write(JSON.stringify({ id, ...event }) + "\n");
}

async function chat(profile: string, access: "readOnly" | "workspaceWrite") {
  let active = 0;
  let stopped = false;
  let selected: string | undefined;
  let selectedInstructions = "";
  let kernel: ReturnType<typeof createKernel> | undefined;
  const background = process.env.KIPIVO_BACKGROUND === "1";
  const native =
    process.env.KIPIVO_NATIVE_TOOLS === "1"
      ? nativeTools((frame) => process.stdout.write(frame + "\n"), {
          browserHost: process.env.KIPIVO_BROWSER_HOST,
          localTerminal: process.env.KIPIVO_LOCAL_TERMINAL === "1",
          background,
          diff: process.env.KIPIVO_DIFF === "1",
        })
      : undefined;
  const project = { root: realpathSync(process.cwd()), access, native };

  async function run(command: Exclude<IncomingCommand, { type: "abort" }>) {
    const id = active;
    try {
      if (command.type === "prompt" && !kernel) {
        const connection = await connectionFor(profile, command.provider, { background });
        selected = command.provider;
        selectedInstructions = command.instructions;
        kernel = createKernel(
          connection,
          { ...project, instructions: command.instructions },
          (event) => send(active, event),
        );
      }
      if (stopped) return send(id, { type: "done", error: KernelFailure.Stopped });
      if (
        !kernel ||
        (command.type === "prompt" &&
          (command.provider !== selected || command.instructions !== selectedInstructions))
      ) {
        throw new Error();
      }
      const error =
        command.type === "prompt"
          ? await kernel.prompt(command.text).finally(() => native?.close())
          : await kernel.compact();
      send(id, { type: "done", error });
    } catch {
      send(id, { type: "done", error: kernel ? KernelFailure.Failed : KernelFailure.Config });
    } finally {
      active = 0;
    }
  }

  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  try {
    for await (const line of input) {
      if (native?.receive(line)) continue;
      const command = parseIncomingCommand(line);
      if (command.type === "abort") {
        if (active === command.id) {
          stopped = true;
          kernel?.abort();
        }
        continue;
      }
      if (active) throw new Error();
      active = command.id;
      stopped = false;
      void run(command);
    }
  } finally {
    stopped = true;
    kernel?.abort();
    native?.disconnect();
  }
}

async function main() {
  stripProviderEnv();
  const [, , mode, profile] = process.argv;
  if (mode === "--version") {
    process.stdout.write(`kipivo-agent ${agentVersion}\n`);
    return;
  }
  if (!profile) throw new Error();
  if (mode === "settings") {
    let raw = "";
    for await (const chunk of process.stdin.setEncoding("utf8")) raw += chunk;
    const result = await settings(profile, JSON.parse(raw));
    process.stdout.write(JSON.stringify(result));
    return;
  }
  if (mode !== "readOnly" && mode !== "workspaceWrite") throw new Error();
  await chat(profile, mode);
}

// Never forward malformed input, private configuration or diagnostics.
void main().catch(() => {
  process.exitCode = 1;
  process.stdin.destroy();
});
