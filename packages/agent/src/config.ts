export type ModelApi =
  | "openai-completions"
  | "openai-responses"
  | "anthropic-messages"
  | "google-generative-ai";
export type ReasoningEffort = "off" | "low" | "medium" | "high";

export const MODEL_APIS: readonly ModelApi[] = [
  "openai-completions",
  "openai-responses",
  "anthropic-messages",
  "google-generative-ai",
];

// Validating a stored connection does not need the model SDK.
export interface ModelConfig {
  model: string;
  baseUrl: string;
  apiKey: string;
  contextWindow: number;
  api?: ModelApi;
  reasoningEffort?: ReasoningEffort;
}

export function isModelApi(value: unknown): value is ModelApi {
  return typeof value === "string" && (MODEL_APIS as readonly string[]).includes(value);
}

export function validateModel(config: ModelConfig) {
  const {
    model: id,
    contextWindow,
    apiKey: key,
    api = "openai-completions",
    reasoningEffort = "off",
  } = config;
  const url = new URL(config.baseUrl);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    !id ||
    !/^[\w./:@+-]{1,188}$/.test(id) ||
    !isModelApi(api) ||
    (reasoningEffort !== "off" &&
      reasoningEffort !== "low" &&
      reasoningEffort !== "medium" &&
      reasoningEffort !== "high") ||
    (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (!key && !local) ||
    key.length > 4096 ||
    /[^\x21-\x7E]/.test(key) ||
    !Number.isSafeInteger(contextWindow) ||
    contextWindow < 8192 ||
    contextWindow > 2_000_000
  )
    throw new Error("Invalid model configuration");
  return url;
}
