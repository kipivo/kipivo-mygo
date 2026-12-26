export const ModelApi = {
  OpenAICompletions: "openai-completions",
  OpenAIResponses: "openai-responses",
  AnthropicMessages: "anthropic-messages",
  GoogleGenerativeAI: "google-generative-ai",
} as const;
export type ModelApi = (typeof ModelApi)[keyof typeof ModelApi];

export const ReasoningEffort = {
  Off: "off",
  Low: "low",
  Medium: "medium",
  High: "high",
} as const;
export type ReasoningEffort = (typeof ReasoningEffort)[keyof typeof ReasoningEffort];

export const MODEL_APIS: readonly ModelApi[] = Object.values(ModelApi);
export const REASONING_EFFORTS: readonly ReasoningEffort[] = Object.values(ReasoningEffort);

// Validating a stored connection does not need the model SDK.
export interface ModelConfig {
  model: string;
  baseUrl: string;
  apiKey: string;
  contextWindow: number;
  api?: ModelApi;
  reasoningEffort?: ReasoningEffort;
  fallbackIds?: readonly string[];
  maskSecrets?: boolean;
}

export function isLoopbackHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

export function isModelApi(value: unknown): value is ModelApi {
  return typeof value === "string" && (MODEL_APIS as readonly string[]).includes(value);
}

export function isReasoningEffort(value: unknown): value is ReasoningEffort {
  return typeof value === "string" && (REASONING_EFFORTS as readonly string[]).includes(value);
}

export function validateModel(config: ModelConfig) {
  const {
    model: id,
    contextWindow,
    apiKey: key,
    api = ModelApi.OpenAICompletions,
    reasoningEffort = ReasoningEffort.Off,
  } = config;
  const url = new URL(config.baseUrl);
  const local = isLoopbackHost(url.hostname);
  if (
    !id ||
    !/^[\w./:@+-]{1,188}$/.test(id) ||
    !isModelApi(api) ||
    !isReasoningEffort(reasoningEffort) ||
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
