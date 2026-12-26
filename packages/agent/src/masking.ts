import type {
  AssistantMessage,
  ImageContent,
  JsonObject,
  JsonValue,
  Message,
  SystemMessage,
  TextContent,
  ThinkingContent,
  ToolCall,
  ToolResultMessage,
  UserMessage,
} from "@earendil-works/pi-ai";

export const SECRET_PLACEHOLDER_PREFIX = "__KIPIVO_SECRET_";
const SECRET_PLACEHOLDER_SUFFIX = "__";
const MAX_VAULT_ENTRIES = 4096;
const MAX_PARTIAL_PREFIX_LEN = SECRET_PLACEHOLDER_PREFIX.length + 8 + 1;

const PLACEHOLDER_EXACT_RE = /^__KIPIVO_SECRET_\d+__$/;
const PLACEHOLDER_GLOBAL_RE = /__KIPIVO_SECRET_(\d+)__/g;
const PARTIAL_TAIL_DIGITS_RE = /^__KIPIVO_SECRET_\d{1,8}_?$/;

const PEM_PRIVATE_KEY_RE =
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]{16,}?-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----/g;

const URL_CREDENTIALS_RE =
  /\b([a-z][a-z0-9+.-]*:\/\/[^/\s:@]{1,128}:)([^/\s@]{6,256})(@[A-Za-z0-9[\].:-]+)/gi;

const TOKEN_PATTERNS: readonly RegExp[] = [
  /\bsk-ant-[A-Za-z0-9_-]{24,256}\b/g,
  /\bsk-(?:proj-|svcacct-|admin-)[A-Za-z0-9_-]{24,256}\b/g,
  /\bsk-[A-Za-z0-9]{32,128}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{50,255})\b/g,
  /\b(?:glpat-[A-Za-z0-9_-]{20,128}|xox[baprs]-[A-Za-z0-9-]{20,255}|npm_[A-Za-z0-9]{36,128}|hf_[A-Za-z0-9]{34,128}|(?:sk|rk)_live_[A-Za-z0-9]{24,128})\b/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,512}\.eyJ[A-Za-z0-9_-]{10,2048}\.[A-Za-z0-9_-]{16,512}\b/g,
];

function isPartialPlaceholderPrefix(candidate: string): boolean {
  if (!candidate || candidate.length > MAX_PARTIAL_PREFIX_LEN) return false;
  if (candidate.length <= SECRET_PLACEHOLDER_PREFIX.length) {
    return SECRET_PLACEHOLDER_PREFIX.startsWith(candidate);
  }
  return PARTIAL_TAIL_DIGITS_RE.test(candidate);
}

function findTrailingPartialCut(text: string, minIndex: number): number {
  const start = Math.max(minIndex, text.length - MAX_PARTIAL_PREFIX_LEN);
  for (let index = start; index < text.length; index++) {
    if (text[index] === "_" && isPartialPlaceholderPrefix(text.slice(index))) {
      return index;
    }
  }
  return text.length;
}

export interface StreamUnmasker {
  push(chunk: string): string;
  flush(): string;
}

/**
 * Session-scoped in-memory vault that swaps inline credentials for deterministic
 * ASCII placeholders before outbound LLM requests and restores them on inbound
 * text, thinking, and tool-call arguments. Raw values never leave memory.
 */
export class SecretVault {
  readonly #bySecret = new Map<string, string>();
  readonly #byToken = new Map<string, string>();
  #nextId = 0;

  get size(): number {
    return this.#byToken.size;
  }

  #placeholderFor(secret: string): string {
    if (!secret || PLACEHOLDER_EXACT_RE.test(secret)) return secret;
    const existing = this.#bySecret.get(secret);
    if (existing) return existing;
    if (this.#byToken.size >= MAX_VAULT_ENTRIES) return `${SECRET_PLACEHOLDER_PREFIX}OVERFLOW__`;
    const token = `${SECRET_PLACEHOLDER_PREFIX}${++this.#nextId}${SECRET_PLACEHOLDER_SUFFIX}`;
    this.#bySecret.set(secret, token);
    this.#byToken.set(token, secret);
    return token;
  }

  maskText(input: string): string {
    if (!input) return input;
    let current = input.replace(PEM_PRIVATE_KEY_RE, (match) => this.#placeholderFor(match));
    current = current.replace(
      URL_CREDENTIALS_RE,
      (full, prefix: string, password: string, suffix: string) => {
        if (PLACEHOLDER_EXACT_RE.test(password)) return full;
        return `${prefix}${this.#placeholderFor(password)}${suffix}`;
      },
    );
    for (const pattern of TOKEN_PATTERNS) {
      current = current.replace(pattern, (match) => this.#placeholderFor(match));
    }
    return current;
  }

  unmaskText(input: string): string {
    return this.#unmaskWithEndOffset(input).text;
  }

  #unmaskWithEndOffset(input: string): { text: string; lastReplacedEnd: number } {
    if (this.#byToken.size === 0 || !input.includes(SECRET_PLACEHOLDER_PREFIX)) {
      return { text: input, lastReplacedEnd: 0 };
    }
    let out = "";
    let cursor = 0;
    let lastReplacedEnd = 0;
    PLACEHOLDER_GLOBAL_RE.lastIndex = 0;
    for (
      let match = PLACEHOLDER_GLOBAL_RE.exec(input);
      match !== null;
      match = PLACEHOLDER_GLOBAL_RE.exec(input)
    ) {
      const token = match[0];
      const secret = this.#byToken.get(token);
      if (secret === undefined) continue;
      out += input.slice(cursor, match.index) + secret;
      cursor = match.index + token.length;
      lastReplacedEnd = out.length;
    }
    if (cursor === 0) return { text: input, lastReplacedEnd: 0 };
    out += input.slice(cursor);
    return { text: out, lastReplacedEnd };
  }

  maskJsonValue(value: JsonValue): JsonValue {
    if (typeof value === "string") return this.maskText(value);
    if (Array.isArray(value)) {
      let changed = false;
      const next = value.map((item) => {
        const masked = this.maskJsonValue(item);
        if (masked !== item) changed = true;
        return masked;
      });
      return changed ? next : value;
    }
    if (value && typeof value === "object") {
      return this.maskJsonObject(value as JsonObject);
    }
    return value;
  }

  maskJsonObject(obj: JsonObject): JsonObject {
    let changed = false;
    const next: Record<string, JsonValue> = {};
    for (const [key, item] of Object.entries(obj)) {
      const masked = this.maskJsonValue(item);
      if (masked !== item) changed = true;
      next[key] = masked;
    }
    return changed ? next : obj;
  }

  unmaskJsonValue(value: JsonValue): JsonValue {
    if (this.#byToken.size === 0) return value;
    if (typeof value === "string") return this.unmaskText(value);
    if (Array.isArray(value)) {
      let changed = false;
      const next = value.map((item) => {
        const restored = this.unmaskJsonValue(item);
        if (restored !== item) changed = true;
        return restored;
      });
      return changed ? next : value;
    }
    if (value && typeof value === "object") {
      return this.unmaskJsonObject(value as JsonObject);
    }
    return value;
  }

  unmaskJsonObject(obj: JsonObject): JsonObject {
    if (this.#byToken.size === 0) return obj;
    let changed = false;
    const next: Record<string, JsonValue> = {};
    for (const [key, item] of Object.entries(obj)) {
      const restored = this.unmaskJsonValue(item);
      if (restored !== item) changed = true;
      next[key] = restored;
    }
    return changed ? next : obj;
  }

  createStreamUnmasker(): StreamUnmasker {
    let pending = "";
    return {
      push: (chunk: string): string => {
        if (!chunk) return "";
        if (this.#byToken.size === 0) {
          if (!pending) return chunk;
          const out = pending + chunk;
          pending = "";
          return out;
        }
        if (!pending && !chunk.includes("_")) return chunk;
        const combined = pending + chunk;
        pending = "";
        const { text, lastReplacedEnd } = this.#unmaskWithEndOffset(combined);
        const cut = findTrailingPartialCut(text, lastReplacedEnd);
        pending = text.slice(cut);
        return text.slice(0, cut);
      },
      flush: (): string => {
        if (!pending) return "";
        const tail = this.unmaskText(pending);
        pending = "";
        return tail;
      },
    };
  }
}

function maskTextBlocks<T extends TextContent | ImageContent>(
  blocks: readonly T[],
  vault: SecretVault,
): T[] | undefined {
  let changed = false;
  const next = blocks.map((part) => {
    if (part.type !== "text") return part;
    const text = vault.maskText(part.text);
    if (text === part.text) return part;
    changed = true;
    return { ...part, text };
  });
  return changed ? (next as T[]) : undefined;
}

function maskSystemMessage(message: SystemMessage, vault: SecretVault): SystemMessage {
  let changed = false;
  let content = message.content;
  if (typeof content === "string") {
    const masked = vault.maskText(content);
    if (masked !== content) {
      content = masked;
      changed = true;
    }
  } else {
    const blocks = maskTextBlocks(content, vault);
    if (blocks) {
      content = blocks;
      changed = true;
    }
  }

  let sections = message.sections;
  if (sections) {
    let sectionsChanged = false;
    const nextSections: Record<string, string | null> = {};
    for (const [key, value] of Object.entries(sections)) {
      if (typeof value === "string") {
        const masked = vault.maskText(value);
        if (masked !== value) sectionsChanged = true;
        nextSections[key] = masked;
      } else {
        nextSections[key] = value;
      }
    }
    if (sectionsChanged) {
      sections = nextSections;
      changed = true;
    }
  }
  return changed ? { ...message, content, ...(sections ? { sections } : {}) } : message;
}

function maskUserMessage(message: UserMessage, vault: SecretVault): UserMessage {
  if (typeof message.content === "string") {
    const content = vault.maskText(message.content);
    return content === message.content ? message : { ...message, content };
  }
  const blocks = maskTextBlocks(message.content, vault);
  return blocks ? { ...message, content: blocks } : message;
}

function maskAssistantMessage(message: AssistantMessage, vault: SecretVault): AssistantMessage {
  let changed = false;
  const content = message.content.map((part) => {
    if (part.type === "text") {
      const text = vault.maskText(part.text);
      if (text === part.text) return part;
      changed = true;
      return { ...part, text };
    }
    if (part.type === "thinking") {
      if (part.redacted) return part;
      const thinking = vault.maskText(part.thinking);
      if (thinking === part.thinking) return part;
      changed = true;
      return { ...part, thinking };
    }
    const args = vault.maskJsonObject(part.arguments);
    if (args === part.arguments) return part;
    changed = true;
    return { ...part, arguments: args };
  });
  return changed ? { ...message, content } : message;
}

function maskToolResultMessage(message: ToolResultMessage, vault: SecretVault): ToolResultMessage {
  const blocks = maskTextBlocks(message.content, vault);
  return blocks ? { ...message, content: blocks } : message;
}

export function maskMessages(
  messages: readonly Message[],
  vault: SecretVault,
): { messages: Message[]; changed: boolean } {
  let changed = false;
  const next = messages.map((message) => {
    let masked: Message = message;
    switch (message.role) {
      case "system":
        masked = maskSystemMessage(message, vault);
        break;
      case "user":
        masked = maskUserMessage(message, vault);
        break;
      case "assistant":
        masked = maskAssistantMessage(message, vault);
        break;
      case "toolResult":
        masked = maskToolResultMessage(message, vault);
        break;
    }
    if (masked !== message) changed = true;
    return masked;
  });
  return { messages: changed ? next : (messages as Message[]), changed };
}

export function unmaskToolCall(toolCall: ToolCall, vault: SecretVault): ToolCall {
  if (vault.size === 0) return toolCall;
  const args = vault.unmaskJsonObject(toolCall.arguments);
  return args === toolCall.arguments ? toolCall : { ...toolCall, arguments: args };
}

export function unmaskAssistantMessage(
  message: AssistantMessage,
  vault: SecretVault,
): AssistantMessage {
  if (vault.size === 0) return message;
  let changed = false;
  const content = message.content.map((part): TextContent | ThinkingContent | ToolCall => {
    if (part.type === "text") {
      const text = vault.unmaskText(part.text);
      if (text === part.text) return part;
      changed = true;
      return { ...part, text };
    }
    if (part.type === "thinking") {
      if (part.redacted) return part;
      const thinking = vault.unmaskText(part.thinking);
      if (thinking === part.thinking) return part;
      changed = true;
      return { ...part, thinking };
    }
    const restored = unmaskToolCall(part, vault);
    if (restored !== part) changed = true;
    return restored;
  });
  return changed ? { ...message, content } : message;
}
