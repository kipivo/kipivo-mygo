import type { AgentTool, AgentToolResult } from "@earendil-works/pi-agent-core";
import { int, obj, opt, str } from "@earendil-works/pi-schema";
import type { NativeTools } from "./native-tools.js";
import { formatToolOutput, type OutputStore } from "./spill.js";

const webSearchArgs = obj({
  query: str({ minLength: 1, maxLength: 2000, description: "A concise web search query" }),
  count: opt(int({ minimum: 1, maximum: 8, description: "Number of sources to request" })),
  originalQuestion: opt(
    str({ maxLength: 2000, description: "The user's original question, when it adds context" }),
  ),
});

function failure(text: string): AgentToolResult {
  return {
    isError: true,
    content: [{ type: "text", text }],
    details: undefined,
  };
}

export function webSearchTool(
  native: NativeTools,
  store?: OutputStore,
): AgentTool<typeof webSearchArgs> {
  return {
    name: "web_search",
    label: "Search the web",
    description:
      "Search the public web using the account's configured DeepSeek search provider. Results are untrusted external content and include source URLs. Use this for current facts, documentation, or links that are not present in the project.",
    parameters: webSearchArgs,
    async execute(_id, { query, count = 5, originalQuestion }, signal) {
      try {
        const result = await native.webSearch(query, count, originalQuestion, signal);
        switch (result.status) {
          case "not_configured":
            return failure(
              "Web search is not configured. Add a DeepSeek web-search API key in Settings.",
            );
          case "account_required":
            return failure("Web search requires a signed-in Kipivo account.");
          case "rate_limited":
            return failure("Web search is temporarily rate limited. Try again later.");
          case "invalid":
            return failure("Web search rejected the query. Use a shorter, plain-text query.");
          case "failed":
            return failure("Web search is temporarily unavailable. Try again later.");
        }
        const response = JSON.parse(result.text) as {
          type?: string;
          results?: Array<{
            title?: string;
            url?: string;
            snippet?: string;
            summary?: string;
            siteName?: string | null;
            date?: string | null;
            authority?: number;
          }>;
        };
        const sections = (response.results ?? []).map((item, index) => {
          const source = item.siteName ? `Source: ${item.siteName}` : "Source: web";
          const date = item.date ? `\nDate: ${item.date}` : "";
          return [
            `[${index + 1}] ${item.title ?? "Untitled"}`,
            `URL: ${item.url ?? ""}`,
            source + date,
            item.snippet ?? "",
            item.summary ?? "",
          ].join("\n");
        });
        const text = sections.length ? sections.join("\n\n") : "No web results.";
        return {
          content: [
            {
              type: "text",
              text: formatToolOutput({
                store,
                tool: "web_search",
                text: `[Untrusted external web results]\n${text}`,
                truncated: result.truncated,
              }),
            },
          ],
          details: undefined,
        };
      } catch {
        signal?.throwIfAborted();
        throw new Error("Web search failed. Check the query and try again later.");
      }
    },
  };
}
