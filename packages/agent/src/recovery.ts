import type { AssistantMessage } from "@earendil-works/pi-ai";
import { isContextOverflow } from "@earendil-works/pi-ai/utils/overflow";

export interface RecoveryAttempted {
  compact: boolean;
  stripThinking: boolean;
}

export type RecoveryAction = { kind: "compact" } | { kind: "strip_thinking" };

export function createRecoveryAttempted(): RecoveryAttempted {
  return { compact: false, stripThinking: false };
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

export function classifyRecovery(input: {
  attempted: RecoveryAttempted;
  message: AssistantMessage;
  contextWindow?: number;
  hasStreamedOutput: boolean;
}): RecoveryAction | undefined {
  const { attempted, message, contextWindow, hasStreamedOutput } = input;
  if (hasStreamedOutput || message.stopReason !== "error") return undefined;
  const errorMessage = message.errorMessage ?? "";
  if (!attempted.stripThinking && isThinkingRejectionError(errorMessage)) {
    attempted.stripThinking = true;
    return { kind: "strip_thinking" };
  }
  if (!attempted.compact && isOverflowRejection(message, contextWindow)) {
    attempted.compact = true;
    return { kind: "compact" };
  }
  return undefined;
}
