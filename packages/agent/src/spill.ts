import type { AgentTool } from "@earendil-works/pi-agent-core";
import { int, obj, opt, str } from "@earendil-works/pi-schema";

const defaultOutputLimit = 8_000;
const defaultPreviewLimit = 2_000;
const defaultReadLines = 200;
const maxReadLines = 500;
const defaultMaxEntries = 16;
const defaultMaxTotalChars = 4 * 1024 * 1024;
const defaultMaxEntryChars = 512 * 1024;

export interface OutputStoreOptions {
  maxEntries?: number;
  maxTotalChars?: number;
  maxEntryChars?: number;
}

export interface SavedOutput {
  id: string;
  chars: number;
  lines: number;
}

interface StoredOutput {
  tool: string;
  lines: string[];
  chars: number;
}

function splitLines(text: string): string[] {
  return text === "" ? [] : text.split("\n");
}

function previewText(text: string, limit: number): { preview: string; nextLine: number } {
  const raw = text.slice(0, limit);
  const lastNewline = raw.lastIndexOf("\n");
  const preview = lastNewline > limit / 2 ? raw.slice(0, lastNewline) : raw;
  const shownLines = preview ? preview.split("\n").length : 0;
  return { preview, nextLine: Math.max(1, shownLines + 1) };
}

function cutHeadTail(text: string, limit: number): string {
  const noteReserve = 120;
  const budget = Math.max(200, limit - noteReserve);
  const headLen = Math.floor(budget / 2);
  const tailLen = budget - headLen;
  const head = text.slice(0, headLen);
  const tail = text.slice(text.length - tailLen);
  const omitted = Math.max(0, text.length - head.length - tail.length);
  return `${head}\n\n[truncated; ${omitted} characters omitted]\n\n${tail}`;
}

export class OutputStore {
  readonly #entries = new Map<string, StoredOutput>();
  readonly #maxEntries: number;
  readonly #maxTotalChars: number;
  readonly #maxEntryChars: number;
  #sequence = 0;
  #totalChars = 0;

  constructor(options: OutputStoreOptions = {}) {
    this.#maxEntries = options.maxEntries ?? defaultMaxEntries;
    this.#maxTotalChars = options.maxTotalChars ?? defaultMaxTotalChars;
    this.#maxEntryChars = options.maxEntryChars ?? defaultMaxEntryChars;
  }

  save(tool: string, text: string): SavedOutput | undefined {
    if (!text || text.length > this.#maxEntryChars || text.length > this.#maxTotalChars) {
      return undefined;
    }
    while (
      this.#entries.size >= this.#maxEntries ||
      this.#totalChars + text.length > this.#maxTotalChars
    ) {
      const oldest = this.#entries.keys().next().value;
      if (!oldest) break;
      const entry = this.#entries.get(oldest);
      this.#entries.delete(oldest);
      if (entry) this.#totalChars -= entry.chars;
    }
    const id = `out-${++this.#sequence}`;
    const lines = splitLines(text);
    this.#entries.set(id, { tool, lines, chars: text.length });
    this.#totalChars += text.length;
    return { id, chars: text.length, lines: lines.length };
  }

  read(input: { id: string; startLine?: number; maxLines?: number; limit?: number }): string {
    const { id, startLine = 1, maxLines = defaultReadLines, limit = defaultOutputLimit } = input;
    if (!/^out-\d+$/.test(id)) throw new Error("Invalid output id.");
    const entry = this.#entries.get(id);
    if (!entry) throw new Error("Saved output not found or evicted.");
    const total = entry.lines.length;
    if (startLine > total) {
      return `(end of saved output ${id}; ${total} lines total)`;
    }
    const boundedLines = Math.min(Math.max(1, maxLines), maxReadLines);
    const selected: string[] = [];
    let chars = 0;
    let endLine = startLine - 1;
    let truncated = false;
    for (let index = startLine - 1; index < total && selected.length < boundedLines; index++) {
      const line = entry.lines[index]!;
      const addition = (selected.length ? 1 : 0) + line.length;
      if (selected.length > 0 && chars + addition > limit) {
        truncated = true;
        break;
      }
      if (line.length > limit) {
        selected.push(line.slice(0, limit));
        endLine = index + 1;
        truncated = true;
        break;
      }
      selected.push(line);
      chars += addition;
      endLine = index + 1;
    }
    if (endLine < total) truncated = true;
    const body = selected.join("\n");
    if (!truncated) return body || "(empty)";
    const nextLine = Math.min(total + 1, endLine + 1);
    const continuation =
      endLine < total
        ? `; call read_output with id: "${id}", startLine: ${nextLine} to continue`
        : "";
    return `${body}\n[truncated at line ${endLine} of ${total}${continuation}]`;
  }
}

export function formatToolOutput(input: {
  store?: OutputStore;
  tool: string;
  text: string;
  limit?: number;
  previewLimit?: number;
  truncated?: boolean;
}): string {
  const {
    store,
    tool,
    text,
    limit = defaultOutputLimit,
    previewLimit = defaultPreviewLimit,
    truncated = false,
  } = input;
  const clean = text.trimEnd();
  if (!clean) return "(empty)";
  if (clean.length <= limit) {
    return truncated && !clean.includes("[truncated") ? `${clean}\n[truncated]` : clean;
  }
  const saved = store?.save(tool, clean);
  if (saved) {
    const { preview, nextLine } = previewText(clean, Math.min(previewLimit, limit));
    const continueHint =
      nextLine <= saved.lines
        ? ` Call read_output({ id: "${saved.id}", startLine: ${nextLine} }) to inspect more.`
        : ` Call read_output({ id: "${saved.id}", startLine: 1 }) to inspect the full output.`;
    return `${preview}\n[truncated] Full ${tool} output (${saved.chars} chars, ${saved.lines} lines) saved as ${saved.id}.${continueHint}`;
  }
  return cutHeadTail(clean, limit);
}

export function formatReadOutput(
  text: string,
  options: { startLine?: number; maxLines?: number; limit?: number } = {},
): string {
  const { startLine = 1, maxLines, limit = defaultOutputLimit } = options;
  const lines = splitLines(text);
  const total = lines.length;
  if (total === 0 || startLine > total) return "(empty)";
  const lineCap =
    maxLines !== undefined
      ? Math.min(Math.max(1, maxLines), maxReadLines)
      : Number.POSITIVE_INFINITY;
  const selected: string[] = [];
  let chars = 0;
  let endLine = startLine - 1;
  let truncated = false;
  for (let index = startLine - 1; index < total; index++) {
    if (selected.length >= lineCap) {
      truncated = true;
      break;
    }
    const line = lines[index]!;
    const addition = (selected.length ? 1 : 0) + line.length;
    if (selected.length > 0 && chars + addition > limit) {
      truncated = true;
      break;
    }
    if (line.length > limit) {
      selected.push(line.slice(0, limit));
      endLine = index + 1;
      truncated = true;
      break;
    }
    selected.push(line);
    chars += addition;
    endLine = index + 1;
  }
  const body = selected.join("\n");
  if (!truncated) return body || "(empty)";
  if (endLine < total) {
    return `${body}\n[truncated at line ${endLine} of ${total}; call read with startLine: ${endLine + 1} to continue]`;
  }
  return `${body}\n[truncated]`;
}

const readOutputArgs = obj({
  id: str({
    minLength: 4,
    maxLength: 32,
    description: "Opaque output handle returned in a truncated tool preview, such as out-1",
  }),
  startLine: opt(int({ minimum: 1, description: "1-based line number to start reading from" })),
  maxLines: opt(int({ minimum: 1, maximum: maxReadLines, description: "Maximum lines to return" })),
});

export function readOutputTool(store: OutputStore): AgentTool<typeof readOutputArgs> {
  return {
    name: "read_output",
    label: "Read saved tool output",
    description:
      "Read a paginated slice of a large tool output saved earlier in this session using its opaque id (for example out-1).",
    parameters: readOutputArgs,
    async execute(_callId, { id, startLine, maxLines }, signal) {
      signal?.throwIfAborted();
      return {
        content: [{ type: "text", text: store.read({ id, startLine, maxLines }) }],
        details: undefined,
      };
    },
  };
}
