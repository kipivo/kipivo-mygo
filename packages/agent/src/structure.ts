import type { AgentTool } from "@earendil-works/pi-agent-core";
import { obj, opt, str } from "@earendil-works/pi-schema";
import type { NativeTools } from "./native-tools.js";
import { formatToolOutput, type OutputStore } from "./spill.js";

const outlineArgs = obj({
  path: str({
    minLength: 1,
    maxLength: 1024,
    description: "Relative path to a TS, JS, Go, Rust, or Python source file",
  }),
});

const mapArgs = obj({
  path: opt(
    str({
      minLength: 1,
      maxLength: 1024,
      description: "Optional relative subdirectory to summarize (defaults to .)",
    }),
  ),
});

export function outlineTool(
  native: NativeTools,
  store?: OutputStore,
): AgentTool<typeof outlineArgs> {
  return {
    name: "outline",
    label: "Outline file symbols",
    description:
      "Parse a TypeScript, JavaScript, Go, Rust, or Python file with Tree-sitter and return its functions, types, classes, and methods with 1-based line ranges.",
    parameters: outlineArgs,
    async execute(_id, { path }, signal) {
      try {
        const result = await native.outline(path, signal);
        return {
          content: [
            {
              type: "text",
              text: formatToolOutput({
                store,
                tool: "outline",
                text: result.text,
                truncated: result.truncated,
              }),
            },
          ],
          details: undefined,
        };
      } catch {
        signal?.throwIfAborted();
        throw new Error(
          "Outline failed. Check that the relative path points to a supported source file.",
        );
      }
    },
  };
}

export function repoMapTool(native: NativeTools, store?: OutputStore): AgentTool<typeof mapArgs> {
  return {
    name: "repo_map",
    label: "Map project symbols",
    description:
      "Summarize top-level symbols across supported source files (TS, JS, Go, Rust, Python) using Tree-sitter while respecting ignore rules and skipping private paths.",
    parameters: mapArgs,
    async execute(_id, { path = "." }, signal) {
      try {
        const result = await native.repoMap(path, signal);
        return {
          content: [
            {
              type: "text",
              text: formatToolOutput({
                store,
                tool: "repo_map",
                text: result.text,
                truncated: result.truncated,
              }),
            },
          ],
          details: undefined,
        };
      } catch {
        signal?.throwIfAborted();
        throw new Error("Repo map failed. Check that the subdirectory exists within the project.");
      }
    },
  };
}
