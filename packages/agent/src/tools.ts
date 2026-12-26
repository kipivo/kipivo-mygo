import { randomUUID } from "node:crypto";
import { constants, lstatSync } from "node:fs";
import { lstat, mkdir, open, opendir, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import type { AgentTool, AgentToolResult } from "@earendil-works/pi-agent-core";
import { arr, int, obj, opt, str } from "@earendil-works/pi-schema";
import { browserTool } from "./browser.js";
import { JitInstructionsTracker } from "./jit-instructions.js";
import type { NativeTools } from "./native-tools.js";
import { batchSearchTool, searchTool } from "./search.js";
import { formatReadOutput, formatToolOutput, OutputStore, readOutputTool } from "./spill.js";
import { outlineTool, repoMapTool } from "./structure.js";
import { proposeTaskTool } from "./task-draft.js";
import { webSearchTool } from "./web-search.js";

export type Access = "readOnly" | "workspaceWrite";

export interface ProjectToolsOptions {
  native?: NativeTools;
  onGuidanceTracker?: (tracker: JitInstructionsTracker) => void;
}

const path = str({
  minLength: 1,
  maxLength: 1024,
  description: "Relative path within the project",
});
const listArgs = obj({ path });
const readArgs = obj({ path, startLine: opt(int({ minimum: 1 })) });
const batchReadItemSchema = obj({
  path,
  startLine: opt(int({ minimum: 1, description: "1-based line number to start reading from" })),
  maxLines: opt(
    int({ minimum: 1, maximum: 500, description: "Maximum lines to read from this file" }),
  ),
});
const batchReadArgs = obj({
  items: arr(batchReadItemSchema, {
    minItems: 1,
    maxItems: 8,
    description: "Up to 8 file slices to read in one turn",
  }),
});
const writeArgs = obj({ path, content: str({ maxLength: 65536 }) });
const editArgs = obj({ path, before: str({ minLength: 1 }), after: str() });
const blocked =
  /^(?:\.{1,2}|\.git|\.pi|\.codex|\.agents|\.kipivo(?:-dev|-mygo)?|\.env(?:\..*)?|\.ssh|\.aws|\.npmrc|\.netrc|\.pgpass|id_(?:rsa|ed25519|ecdsa|dsa)|.+\.(?:pem|key|p12|pfx|kdbx))$/i;
const maxFileBytes = 1024 * 1024;
const maxWriteBytes = 256 * 1024;
const maxWriteLines = 3500;
const generated = new Set(["node_modules", "target", "dist", "vendor"]);
function blockedPart(part: string) {
  return blocked.test(part) || part.startsWith(".") || generated.has(part.toLowerCase());
}

// Keep filesystem errors and absolute paths out of the model's transcript.
async function execute(
  signal: AbortSignal | undefined,
  run: () => Promise<string | AgentToolResult>,
): Promise<AgentToolResult> {
  signal?.throwIfAborted();
  try {
    const result = await run();
    if (typeof result !== "string") return result;
    return { content: [{ type: "text", text: result }], details: undefined };
  } catch {
    throw new Error(
      "Operation failed. Check the relative path, file type, size and permissions. Links and private configuration paths are restricted.",
    );
  }
}

export function projectTools(
  root: string,
  access: Access,
  nativeOrOptions?: NativeTools | ProjectToolsOptions,
) {
  const native =
    nativeOrOptions && "search" in nativeOrOptions ? nativeOrOptions : nativeOrOptions?.native;
  const onGuidanceTracker =
    nativeOrOptions && !("search" in nativeOrOptions)
      ? nativeOrOptions.onGuidanceTracker
      : undefined;
  // A user may select their profile itself or a parent of it as a project.
  if (root.split(/[\\/]/).some((part) => blocked.test(part))) return [];
  // A long-running worker must not follow a replacement directory at the same path.
  const project = lstatSync(root, { bigint: true });
  if (!project.isDirectory()) return [];

  async function verifyProjectRoot() {
    if ((await realpath(root)) !== root) throw new Error();
    const identity = await lstat(root, { bigint: true });
    if (project.dev !== identity.dev || project.ino !== identity.ino) throw new Error();
  }

  // Keep the latest successful read as the optimistic-concurrency baseline for
  // a later write in the same worker turn. The Go host still rechecks the file
  // immediately before replacing it.
  const readBaselines = new Map<string, string>();

  async function locate(input: string, mode: "dir" | "read" | "write", createParents = true) {
    if (isAbsolute(input)) throw new Error();
    await verifyProjectRoot();
    const parts = input.split(/[\\/]/);
    if (parts[0] === ".") parts.shift();
    if (mode === "dir" && parts.at(-1) === "") parts.pop();
    if (
      (!parts.length && mode !== "dir") ||
      parts.some((part) => !part || blockedPart(part) || /[:\0]|[. ]$/.test(part))
    )
      throw new Error();
    let current = root;
    for (const [index, part] of parts.entries()) {
      current = join(current, part);
      const entry = await lstat(current).catch((error: NodeJS.ErrnoException) => {
        if (mode === "write" && error.code === "ENOENT") return undefined;
        throw error;
      });
      if (index === parts.length - 1 && mode !== "dir") {
        if (entry && (!entry.isFile() || entry.nlink !== 1)) throw new Error();
        return { file: current, mode: entry?.mode };
      }
      if (!entry) {
        if (!createParents && mode === "write") return { file: join(root, ...parts) };
        if (!createParents) throw new Error();
        await mkdir(current);
      } else if (!entry.isDirectory()) throw new Error();
      if ((await realpath(current)) !== current) throw new Error();
    }
    return { file: current };
  }

  async function read(input: string) {
    const { file } = await locate(input, "read");
    const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.nlink !== 1 || info.size > maxFileBytes) throw new Error();
      const data = await handle.readFile();
      if (data.includes(0)) throw new Error();
      const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data);
      readBaselines.set(input, text);
      return text;
    } finally {
      await handle.close();
    }
  }

  async function write(
    input: string,
    content: string,
    signal?: AbortSignal,
    expectedBefore?: string,
  ): Promise<string | AgentToolResult> {
    if (
      access === "readOnly" ||
      Buffer.byteLength(content) > maxWriteBytes ||
      content.split("\n").length - 1 > maxWriteLines
    )
      throw new Error();
    const target = await locate(input, "write", !native);
    const hasBaseline = expectedBefore !== undefined || readBaselines.has(input);
    const baseline = expectedBefore ?? readBaselines.get(input);
    const before = native
      ? hasBaseline
        ? baseline
        : target.mode === undefined
          ? undefined
          : await read(input)
      : undefined;
    if (native) {
      const outcome = await native.write(
        input,
        target.mode === undefined ? undefined : before,
        content,
        signal,
      );
      if (outcome === "conflict") {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: "No changes were written. The file changed outside this turn. Read it again and retry.",
            },
          ],
          details: undefined,
        };
      }
      if (outcome === "invalid") {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: "No changes were written. The file is restricted, too large, or contains too many lines.",
            },
          ],
          details: undefined,
        };
      }
      readBaselines.set(input, content);
      return "Saved.";
    }
    const temp = join(dirname(target.file), ".kipivo-" + randomUUID());
    await writeFile(temp, content, { flag: "wx", mode: target.mode ?? 0o600 });
    try {
      const { file } = await locate(input, "write");
      signal?.throwIfAborted();
      await rename(temp, file);
    } finally {
      await unlink(temp).catch(() => {});
    }
    return "Saved.";
  }

  const store = native ? new OutputStore() : undefined;
  const guidance = new JitInstructionsTracker({ readFile: read });
  onGuidanceTracker?.(guidance);

  async function withGuidance(
    relPath: string,
    body: string | AgentToolResult,
  ): Promise<string | AgentToolResult> {
    if (typeof body !== "string") return body;
    const extra = await guidance.collectForPath(relPath);
    return extra ? `${body}\n\n${extra}` : body;
  }

  const list: AgentTool<typeof listArgs> = {
    name: "list",
    label: "List files",
    parameters: listArgs,
    description: "List up to 200 files and directories. Use . for the project root.",
    execute: (_id, { path }, signal) =>
      execute(signal, async () => {
        const entries = [];
        const dir = await opendir((await locate(path, "dir")).file);
        for await (const item of dir) {
          if (blockedPart(item.name) || (!item.isDirectory() && !item.isFile())) continue;
          entries.push(item.name + (item.isDirectory() ? "/" : ""));
          if (entries.length === 200) break;
        }
        return formatToolOutput({ store, tool: "list", text: entries.sort().join("\n") });
      }),
  };
  const readFile: AgentTool<typeof readArgs> = {
    name: "read",
    label: "Read file",
    parameters: readArgs,
    description: "Read a UTF-8 text file, starting at a 1-based line. Files up to 1 MiB.",
    execute: (_id, { path, startLine = 1 }, signal) =>
      execute(signal, async () =>
        withGuidance(path, formatReadOutput(await read(path), { startLine })),
      ),
  };
  const batchRead: AgentTool<typeof batchReadArgs> = {
    name: "batch_read",
    label: "Batch read files",
    parameters: batchReadArgs,
    description:
      "Read up to 8 UTF-8 text file slices in one call. Prefer this when inspecting several related files at once.",
    execute: (_id, { items }, signal) =>
      execute(signal, async () => {
        await verifyProjectRoot();
        const perItemCharLimit = Math.max(1500, Math.floor(8000 / Math.max(1, items.length)));
        const sections: string[] = [];
        const extras: string[] = [];

        for (const item of items) {
          signal?.throwIfAborted();
          await verifyProjectRoot();
          const startLine = item.startLine ?? 1;
          try {
            const content = await read(item.path);
            const slice = formatReadOutput(content, {
              startLine,
              maxLines: item.maxLines,
              limit: store ? 8000 : perItemCharLimit,
            });
            sections.push(`=== ${item.path} (from line ${startLine}) ===\n${slice}`);
            const extra = await guidance.collectForPath(item.path);
            if (extra) extras.push(extra);
          } catch {
            sections.push(`=== ${item.path} ===\n[file unavailable or restricted]`);
          }
        }

        const combined = extras.length
          ? `${sections.join("\n\n")}\n\n${extras.join("\n\n")}`
          : sections.join("\n\n");
        return formatToolOutput({ store, tool: "batch_read", text: combined });
      }),
  };
  const tools: AgentTool[] = [list, readFile, batchRead];
  if (native && store) {
    tools.push(
      searchTool(native, read, store),
      batchSearchTool(native, read, store),
      outlineTool(native, store),
      repoMapTool(native, store),
      readOutputTool(store),
    );
    if (!native.background) {
      if (!native.localTerminal) tools.push(webSearchTool(native, store));
      tools.push(proposeTaskTool(native));
    }
  }
  if (native?.browserHost) tools.push(browserTool(native, store));
  if (access === "readOnly") return tools;
  const writeFileTool: AgentTool<typeof writeArgs> = {
    name: "write",
    label: "Write file",
    parameters: writeArgs,
    description: "Create or replace a project text file. Creates missing parent directories.",
    execute: (_id, { path, content }, signal) =>
      execute(signal, async () => withGuidance(path, await write(path, content, signal))),
  };
  const edit: AgentTool<typeof editArgs> = {
    name: "edit",
    label: "Edit file",
    parameters: editArgs,
    description: "Replace an exact, unique occurrence of before with after in a project file.",
    execute: (_id, { path, before, after }, signal) =>
      execute(signal, async () => {
        const original = await read(path);
        if (!original.includes(before) || original.indexOf(before) !== original.lastIndexOf(before))
          return {
            isError: true,
            content: [
              { type: "text", text: "No changes. The expected text must match exactly once." },
            ],
            details: undefined,
          };
        return withGuidance(
          path,
          await write(
            path,
            original.replace(before, () => after),
            signal,
            original,
          ),
        );
      }),
  };
  tools.push(writeFileTool, edit);
  return tools;
}
