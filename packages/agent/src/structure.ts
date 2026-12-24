import type { AgentTool } from "@earendil-works/pi-agent-core";
import { obj, opt, str } from "@earendil-works/pi-schema";
import type { NativeTools } from "./native-tools.js";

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

function boundOutput(text: string, truncated: boolean): string {
  const clean = text.trimEnd();
  if (clean.length > 8000) return clean.slice(0, 8000) + "\n[truncated]";
  if (truncated && !clean.includes("[truncated")) return clean + "\n[truncated]";
  return clean || "(empty)";
}

export function outlineTool(native: NativeTools): AgentTool<typeof outlineArgs> {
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
          content: [{ type: "text", text: boundOutput(result.text, result.truncated) }],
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

export function repoMapTool(native: NativeTools): AgentTool<typeof mapArgs> {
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
          content: [{ type: "text", text: boundOutput(result.text, result.truncated) }],
          details: undefined,
        };
      } catch {
        signal?.throwIfAborted();
        throw new Error("Repo map failed. Check that the subdirectory exists within the project.");
      }
    },
  };
}
