import type { AgentTool } from "@earendil-works/pi-agent-core";
import { arr, bool, obj, opt, str } from "@earendil-works/pi-schema";
import type { NativeTools } from "./native-tools.js";
import { formatToolOutput, type OutputStore } from "./spill.js";

const querySchema = obj({
  pattern: str({ minLength: 1, maxLength: 512, description: "Single-line search pattern" }),
  regex: opt(bool({ description: "Use a ripgrep regular expression instead of literal text" })),
  ignoreCase: opt(bool()),
});

const batchSearchArgs = obj({
  queries: arr(querySchema, {
    minItems: 1,
    maxItems: 5,
    description: "Up to 5 project search queries to run in one turn",
  }),
});

async function executeVerifiedQuery(input: {
  native: NativeTools;
  read: (path: string) => Promise<string>;
  cache: Map<string, string[] | undefined>;
  pattern: string;
  regex?: boolean;
  ignoreCase?: boolean;
  maxMatches: number;
  signal?: AbortSignal;
}): Promise<{ matches: string[]; truncated: boolean }> {
  const { native, read, cache, pattern, regex, ignoreCase, maxMatches, signal } = input;
  const mode = (regex ? "regex" : "literal") + (ignoreCase ? "-i" : "");
  const result = await native.search(pattern, mode, signal);
  const matches: string[] = [];
  let truncated = result.truncated;

  for (const record of result.text.split("\n")) {
    signal?.throwIfAborted();
    if (!record) continue;
    const entry = JSON.parse(record);
    if (entry.type !== "match") continue;
    const { path, line_number: n, lines: found } = entry.data;
    if (
      typeof path?.text !== "string" ||
      typeof found?.text !== "string" ||
      !Number.isSafeInteger(n) ||
      n < 1
    ) {
      continue;
    }
    // Only return a match after the same checks as read, including hard
    // links, file size, path components, binary content and UTF-8 validity.
    const file = path.text.replace(/^\.[\\/]/, "");
    if (/[\r\n]/.test(file)) continue;
    let lines = cache.get(file);
    if (!cache.has(file)) {
      const source = await read(file).catch(() => undefined);
      lines = source?.split("\n");
      cache.set(file, lines);
    }
    const line = lines?.[n - 1];
    if (line === undefined || line !== found.text.replace(/\n$/, "")) continue;
    const text = line.trimEnd();
    const match = file + ":" + n + ":" + (text.length > 400 ? text.slice(0, 399) + "…" : text);
    if (matches.length >= maxMatches) {
      truncated = true;
      break;
    }
    matches.push(match);
  }
  return { matches, truncated };
}

export function searchTool(
  native: NativeTools,
  read: (path: string) => Promise<string>,
  store?: OutputStore,
): AgentTool<typeof querySchema> {
  return {
    name: "search",
    label: "Search project",
    description:
      "Search the project's UTF-8 files with ripgrep. Respects ignore files and skips private paths. Returns up to 40 matches as path:line:text. Defaults to case-sensitive literal text.",
    parameters: querySchema,
    async execute(_id, { pattern, regex, ignoreCase }, signal) {
      try {
        const { matches, truncated } = await executeVerifiedQuery({
          native,
          read,
          cache: new Map(),
          pattern,
          regex,
          ignoreCase,
          maxMatches: 40,
          signal,
        });
        if (truncated) matches.push("[truncated; narrow the pattern]");
        const joined = matches.join("\n");
        return {
          content: [
            {
              type: "text",
              text: joined
                ? formatToolOutput({ store, tool: "search", text: joined, truncated })
                : "No matches.",
            },
          ],
          details: undefined,
        };
      } catch {
        signal?.throwIfAborted();
        throw new Error(
          "Project search failed. Check the single-line pattern and try a narrower search.",
        );
      }
    },
  };
}

export function batchSearchTool(
  native: NativeTools,
  read: (path: string) => Promise<string>,
  store?: OutputStore,
): AgentTool<typeof batchSearchArgs> {
  return {
    name: "batch_search",
    label: "Batch search project",
    description:
      "Run up to 5 ripgrep searches in one call, sharing verified file reads across queries. Returns up to 25 matches per query (80 total) as grouped sections.",
    parameters: batchSearchArgs,
    async execute(_id, { queries }, signal) {
      try {
        const cache = new Map<string, string[] | undefined>();
        const sections: string[] = [];
        let totalMatches = 0;
        let anyTruncated = false;

        for (const query of queries) {
          signal?.throwIfAborted();
          const remaining = Math.max(0, 80 - totalMatches);
          if (remaining === 0) {
            anyTruncated = true;
            sections.push(`=== ${query.pattern} ===\n[truncated; batch match limit reached]`);
            continue;
          }
          const { matches, truncated } = await executeVerifiedQuery({
            native,
            read,
            cache,
            pattern: query.pattern,
            regex: query.regex,
            ignoreCase: query.ignoreCase,
            maxMatches: Math.min(25, remaining),
            signal,
          });
          totalMatches += matches.length;
          if (truncated) {
            anyTruncated = true;
            matches.push("[truncated; narrow the pattern]");
          }
          sections.push(
            `=== ${query.pattern} ===\n${matches.length ? matches.join("\n") : "No matches."}`,
          );
        }

        return {
          content: [
            {
              type: "text",
              text: formatToolOutput({
                store,
                tool: "batch_search",
                text: sections.join("\n\n"),
                truncated: anyTruncated,
              }),
            },
          ],
          details: undefined,
        };
      } catch {
        signal?.throwIfAborted();
        throw new Error(
          "Project search failed. Check the single-line pattern and try a narrower search.",
        );
      }
    },
  };
}
