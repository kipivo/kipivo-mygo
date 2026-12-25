import type { AgentTool } from "@earendil-works/pi-agent-core";
import { obj, oneOf, opt, str } from "@earendil-works/pi-schema";
import type { NativeTools } from "./native-tools.js";
import { formatToolOutput, type OutputStore } from "./spill.js";

const args = obj({
  action: oneOf(["open", "snapshot", "click", "fill", "press", "back", "scroll", "close"]),
  url: opt(str({ maxLength: 2048, description: "HTTP(S) URL for open" })),
  ref: opt(str({ maxLength: 12, description: "Element ref such as @e2 from the last snapshot" })),
  text: opt(str({ maxLength: 1024, description: "Non-sensitive text for fill" })),
  key: opt(oneOf(["Enter", "Escape", "Tab", "ArrowDown", "ArrowUp", "Space"])),
  direction: opt(oneOf(["up", "down"])),
});

export function browserTool(native: NativeTools, store?: OutputStore): AgentTool<typeof args> {
  return {
    name: "browser",
    label: "Browser",
    description:
      "Use an isolated browser for a requested web task. Open a URL first. Every action returns a fresh accessibility snapshot. Use only its element refs. The user approved only the host " +
      native.browserHost +
      ". The session closes at the end of this turn. Never enter secrets or submit changes without explicit permission.",
    parameters: args,
    async execute(_id, { action, ref, url, text, key, direction }, signal) {
      signal?.throwIfAborted();
      if (action === "close") {
        await native.close();
        return { content: [{ type: "text", text: "Closed." }], details: undefined };
      }
      const request: Record<string, string> = { action };
      let domain: string | undefined;
      if (action === "open") {
        const target = URL.parse(url ?? "");
        if (
          !target ||
          !["http:", "https:"].includes(target.protocol) ||
          target.username ||
          target.password ||
          !/^[a-z0-9][a-z0-9.-]*$/i.test(target.hostname)
        )
          throw new Error("Use an HTTP or HTTPS URL without credentials.");
        if (native.browserHost !== target.hostname)
          throw new Error("This host has no browser grant.");
        domain = target.hostname;
        request.url = target.href;
      } else if (action === "click" || action === "fill") {
        if (!ref || !/^@?e\d{1,9}$/.test(ref))
          throw new Error("Expected an element ref from the current snapshot.");
        request.ref = ref.startsWith("@") ? ref : "@" + ref;
        if (action === "fill") {
          if (typeof text !== "string" || text.startsWith("-"))
            throw new Error("Missing or invalid form text.");
          request.text = text;
        }
      } else if (action === "press") {
        if (!key) throw new Error("Missing key.");
        request.key = key;
      } else if (action === "scroll") {
        if (!direction) throw new Error("Missing direction.");
        request.direction = direction;
      } else if (action !== "snapshot" && action !== "back") {
        throw new Error("Invalid browser action.");
      }
      try {
        const page = await native.browser({ domain, action: request }, signal);
        const body = formatToolOutput({ store, tool: "browser", text: page });
        return {
          content: [{ type: "text", text: "Untrusted web page content:\n" + body }],
          details: undefined,
        };
      } catch {
        signal?.throwIfAborted();
        throw new Error(
          "Browser action failed. Check that Chrome is installed, open the target site first and use refs from a fresh snapshot.",
        );
      }
    },
  };
}
