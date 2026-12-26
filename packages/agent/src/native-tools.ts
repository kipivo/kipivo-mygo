import { createHash } from "node:crypto";

// Private framed requests between the desktop worker and the Go host.
const prefix = "\x1e";

type Result = { text: string; truncated: boolean; status?: string };
type Call = {
  operation:
    | "search"
    | "outline"
    | "map"
    | "browser"
    | "web_search"
    | "propose_task"
    | "close"
    | "change"
    | "write"
    | "check_checkout";
  option: string;
  input: string;
};

export function nativeTools(
  send: (frame: string) => void,
  options: {
    browserHost?: string;
    diff?: boolean;
    background?: boolean;
    localTerminal?: boolean;
  } = {},
) {
  let sequence = 0;
  let disconnected = false;
  let pending:
    | {
        id: number;
        accepted: readonly string[];
        resolve: (result: Result) => void;
        reject: () => void;
      }
    | undefined;
  let host: string | undefined;

  async function request(
    { operation, option, input }: Call,
    signal?: AbortSignal,
    accepted = ["ok", "truncated"],
  ) {
    signal?.throwIfAborted();
    if (disconnected || pending || ["\r", "\n", "\0", prefix].some((c) => input.includes(c)))
      throw new Error("Invalid tool request");
    const id = ++sequence;
    const { promise, resolve, reject } = Promise.withResolvers<Result>();
    pending = {
      id,
      accepted,
      resolve,
      reject: () => reject(new Error("Native tool unavailable")),
    };
    const cancel = () => send(prefix + id + "\tcancel");
    try {
      signal?.addEventListener("abort", cancel, { once: true });
      send([prefix + id, operation, option, input].join("\t"));
      const result = await promise;
      signal?.throwIfAborted();
      if (operation !== "write" && operation !== "web_search") delete result.status;
      return result;
    } finally {
      signal?.removeEventListener("abort", cancel);
      pending = undefined;
    }
  }

  async function close() {
    if (!host) return;
    host = undefined;
    await request({ operation: "close", option: "", input: "" });
  }

  return {
    browserHost: options.background || options.localTerminal ? undefined : options.browserHost,
    background: options.background,
    localTerminal: options.localTerminal,
    async proposeTask(draft: object, signal?: AbortSignal) {
      if (options.background) throw new Error("Task proposals require a foreground chat");
      await request(
        { operation: "propose_task", option: "", input: JSON.stringify(draft) },
        signal,
        ["ok"],
      );
    },
    async checkCheckout(signal?: AbortSignal) {
      await request({ operation: "check_checkout", option: "", input: "" }, signal, ["ok"]);
    },
    async saved(path: string, before: string | undefined, after: string) {
      const counts = options.diff && before !== undefined ? diffLines(before, after) : undefined;
      // A missing summary must never turn a successful write into a failed tool call.
      await request({
        operation: "change",
        option: "",
        input: JSON.stringify({ path, ...counts }),
      }).catch(() => {});
    },
    async write(path: string, before: string | undefined, after: string, signal?: AbortSignal) {
      const counts = options.diff ? diffLines(before ?? "", after) : undefined;
      const result = await request(
        {
          operation: "write",
          option: "",
          input: JSON.stringify({
            path,
            exists: before !== undefined,
            hash: before === undefined ? "" : createHash("sha256").update(before).digest("hex"),
            content: Buffer.from(after, "utf8").toString("base64"),
            ...counts,
          }),
        },
        signal,
        ["ok", "conflict", "invalid"],
      );
      if (result.status === "conflict") return "conflict" as const;
      if (result.status === "invalid") return "invalid" as const;
      return "ok" as const;
    },
    receive(line: string) {
      if (!line.startsWith(prefix)) return false;
      // Only the first two tabs delimit fields. Results may contain tabs.
      const idEnd = line.indexOf("\t", 1);
      if (!pending || idEnd < 0 || line.slice(1, idEnd) !== String(pending.id))
        throw new Error("Unexpected tool reply");
      const statusEnd = line.indexOf("\t", idEnd + 1);
      const status = line.slice(idEnd + 1, statusEnd);
      if (statusEnd >= 0 && pending.accepted.includes(status)) {
        const text = line.slice(statusEnd + 1).replaceAll(prefix, "\n");
        pending.resolve({ text, truncated: status === "truncated", status });
      } else pending.reject();
      return true;
    },
    disconnect() {
      disconnected = true;
      host = undefined;
      pending?.reject();
    },
    search(pattern: string, mode: string, signal?: AbortSignal) {
      return request({ operation: "search", option: mode, input: pattern }, signal);
    },
    outline(path: string, signal?: AbortSignal) {
      return request({ operation: "outline", option: "", input: path }, signal);
    },
    repoMap(path = ".", signal?: AbortSignal) {
      return request({ operation: "map", option: "", input: path }, signal);
    },
    webSearch(query: string, count = 5, originalQuestion?: string, signal?: AbortSignal) {
      return request(
        {
          operation: "web_search",
          option: "",
          input: JSON.stringify({ query, count, originalQuestion }),
        },
        signal,
        ["ok", "not_configured", "account_required", "rate_limited", "invalid", "failed"],
      );
    },
    async browser(
      input: { domain?: string; action: Record<string, string> },
      signal?: AbortSignal,
    ) {
      signal?.throwIfAborted();
      if (disconnected || pending) throw new Error("Browser unavailable");
      if (input.domain) host = input.domain;
      if (!host) throw new Error("Open a page first");
      const reply = await request(
        { operation: "browser", option: host, input: JSON.stringify(input.action) },
        signal,
      );
      return reply.text;
    },
    close,
  };
}

export type NativeTools = ReturnType<typeof nativeTools>;

// Equal lines receive the same small integer on both sides. The native diff
// engine needs no file contents. Keep both the wire size and LCS work bounded.
export function diffLines(before: string, after: string) {
  if (before.length + after.length > 256 * 1024) return;
  const ids = new Map<string, number>();
  function encode(text: string) {
    const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
    if (lines.length > 1200) return;
    return lines.map((line) => {
      if (!ids.has(line)) ids.set(line, ids.size + 1);
      return ids.get(line)!;
    });
  }
  const left = encode(before);
  const right = encode(after);
  return left && right ? { left, right } : undefined;
}
