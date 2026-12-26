import type { AssistantMessage } from "@earendil-works/pi-ai";
import { isContextOverflow } from "@earendil-works/pi-ai/utils/overflow";

export const MAX_TRANSIENT_RETRIES = 2;
const transientBackoffMs = [200, 500] as const;

export const RecoveryKind = {
  Compact: "compact",
  StripThinking: "strip_thinking",
  RetryTransient: "retry_transient",
  SwitchFallback: "switch_fallback",
} as const;
export type RecoveryKind = (typeof RecoveryKind)[keyof typeof RecoveryKind];

export interface RecoveryAttempted {
  compact: boolean;
  stripThinking: boolean;
  transientRetries: number;
  fallbackIndex: number;
}

export type RecoveryAction =
  | { kind: typeof RecoveryKind.Compact }
  | { kind: typeof RecoveryKind.StripThinking }
  | { kind: typeof RecoveryKind.RetryTransient; delayMs: number }
  | { kind: typeof RecoveryKind.SwitchFallback; nextIndex: number };

export function createRecoveryAttempted(fallbackIndex = 0): RecoveryAttempted {
  return {
    compact: false,
    stripThinking: false,
    transientRetries: 0,
    fallbackIndex,
  };
}

const thinkingRejectionFragments = [
  "invalid signature in thinking",
  "invalid thinking signature",
  "thinking block",
  "redacted_thinking",
  "signature in `thinking`",
  "cannot be modified when thinking is enabled",
];

const overflowFallbackFragments = [
  "context_length_exceeded",
  "context_window_exceeded",
  "model_context_window_exceeded",
  "prompt is too long",
  "prompt_too_long",
];

const transientErrorPatterns = [
  /\b(?:429|502|503|504|529)\b/,
  /\brate[_ -]?limit/i,
  /\btoo many requests\b/i,
  /\boverloaded(?:_error)?\b/i,
  /\bservice[_ -]?unavailable\b/i,
  /\bbad[_ -]?gateway\b/i,
  /\bgateway[_ -]?timeout\b/i,
  /\b(?:econnreset|etimedout|econnrefused|socket hang up|fetch failed)\b/i,
];

function containsAny(haystack: string, fragments: readonly string[]): boolean {
  const lower = haystack.toLowerCase();
  return fragments.some((fragment) => lower.includes(fragment));
}

export function isThinkingRejectionError(errorMessage: string): boolean {
  if (!errorMessage) return false;
  return containsAny(errorMessage, thinkingRejectionFragments);
}

export function isOverflowRejection(message: AssistantMessage, contextWindow?: number): boolean {
  if (message.stopReason !== "error") return false;
  if (isContextOverflow(message, contextWindow)) return true;
  return containsAny(message.errorMessage ?? "", overflowFallbackFragments);
}

export function isTransientProviderError(errorMessage: string): boolean {
  if (!errorMessage) return false;
  // Never retry explicit auth or client validation failures.
  if (/\b(?:400|401|403|404|413|422)\b/.test(errorMessage)) return false;
  return transientErrorPatterns.some((pattern) => pattern.test(errorMessage));
}

export function classifyRecovery(input: {
  attempted: RecoveryAttempted;
  message: AssistantMessage;
  contextWindow?: number;
  hasStreamedOutput: boolean;
  fallbackCount?: number;
}): RecoveryAction | undefined {
  const { attempted, message, contextWindow, hasStreamedOutput, fallbackCount = 0 } = input;
  if (hasStreamedOutput || message.stopReason !== "error") return undefined;
  const errorMessage = message.errorMessage ?? "";
  if (!attempted.stripThinking && isThinkingRejectionError(errorMessage)) {
    attempted.stripThinking = true;
    return { kind: RecoveryKind.StripThinking };
  }
  if (!attempted.compact && isOverflowRejection(message, contextWindow)) {
    attempted.compact = true;
    return { kind: RecoveryKind.Compact };
  }
  if (
    attempted.transientRetries < MAX_TRANSIENT_RETRIES &&
    isTransientProviderError(errorMessage)
  ) {
    const delayMs =
      transientBackoffMs[attempted.transientRetries] ??
      transientBackoffMs[transientBackoffMs.length - 1]!;
    attempted.transientRetries++;
    return { kind: RecoveryKind.RetryTransient, delayMs };
  }
  if (
    fallbackCount > 0 &&
    attempted.fallbackIndex < fallbackCount &&
    isTransientProviderError(errorMessage)
  ) {
    const nextIndex = ++attempted.fallbackIndex;
    // Allow one transient retry on the fallback endpoint without doubling full backoff chains.
    attempted.transientRetries = MAX_TRANSIENT_RETRIES - 1;
    return { kind: RecoveryKind.SwitchFallback, nextIndex };
  }
  return undefined;
}
