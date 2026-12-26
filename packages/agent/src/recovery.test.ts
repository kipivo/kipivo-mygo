import assert from "node:assert/strict";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import { test } from "vitest";
import { classifyRecovery, createRecoveryAttempted, RecoveryKind } from "./recovery.js";

function errorMessage(errorText: string): AssistantMessage {
  return {
    role: "assistant",
    content: [],
    api: "openai-completions",
    provider: "kipivo",
    model: "sample",
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "error",
    errorMessage: errorText,
    timestamp: 0,
  };
}

test("classifyRecovery triggers compact once on provider context overflow errors", () => {
  const attempted = createRecoveryAttempted();
  const samples = [
    "400 context_length_exceeded: maximum context length is 128000 tokens",
    "prompt is too long: 213462 tokens > 200000 maximum",
    "The input token count (1196265) exceeds the maximum number of tokens allowed",
  ];
  for (const sample of samples) {
    const fresh = createRecoveryAttempted();
    assert.deepEqual(
      classifyRecovery({
        attempted: fresh,
        message: errorMessage(sample),
        contextWindow: 128_000,
        hasStreamedOutput: false,
      }),
      { kind: RecoveryKind.Compact },
    );
  }
  assert.deepEqual(
    classifyRecovery({
      attempted,
      message: errorMessage(samples[0]!),
      hasStreamedOutput: false,
    }),
    { kind: RecoveryKind.Compact },
  );
  // Never retries the same recovery action twice in one request step.
  assert.equal(
    classifyRecovery({
      attempted,
      message: errorMessage(samples[0]!),
      hasStreamedOutput: false,
    }),
    undefined,
  );
});

test("classifyRecovery triggers strip_thinking on thinking signature rejections and ignores normal 400s", () => {
  const attempted = createRecoveryAttempted();
  assert.deepEqual(
    classifyRecovery({
      attempted,
      message: errorMessage("messages.2.content.0: Invalid signature in thinking block"),
      hasStreamedOutput: false,
    }),
    { kind: RecoveryKind.StripThinking },
  );
  assert.equal(
    classifyRecovery({
      attempted,
      message: errorMessage("messages.2.content.0: Invalid signature in thinking block"),
      hasStreamedOutput: false,
    }),
    undefined,
  );
  // Partial streamed output disables request-level retry.
  assert.equal(
    classifyRecovery({
      attempted: createRecoveryAttempted(),
      message: errorMessage("prompt is too long"),
      hasStreamedOutput: true,
    }),
    undefined,
  );
  // Unrelated 4xx client/auth errors must not trigger any recovery.
  for (const benign of [
    "400 Invalid parameter: temperature must be between 0 and 2",
    "401 Unauthorized",
    "403 Forbidden",
  ]) {
    assert.equal(
      classifyRecovery({
        attempted: createRecoveryAttempted(),
        message: errorMessage(benign),
        hasStreamedOutput: false,
      }),
      undefined,
    );
  }
});

test("classifyRecovery retries transient 429 and 5xx provider errors up to two times with backoff", () => {
  const attempted = createRecoveryAttempted();
  assert.deepEqual(
    classifyRecovery({
      attempted,
      message: errorMessage("429 Too Many Requests"),
      hasStreamedOutput: false,
    }),
    { kind: RecoveryKind.RetryTransient, delayMs: 200 },
  );
  assert.deepEqual(
    classifyRecovery({
      attempted,
      message: errorMessage("503 Service Unavailable"),
      hasStreamedOutput: false,
    }),
    { kind: RecoveryKind.RetryTransient, delayMs: 500 },
  );
  assert.equal(
    classifyRecovery({
      attempted,
      message: errorMessage("503 Service Unavailable"),
      hasStreamedOutput: false,
    }),
    undefined,
  );
});

test("classifyRecovery fails over across configured fallback endpoints after primary transient retries exhaust", () => {
  const attempted = createRecoveryAttempted();
  assert.deepEqual(
    classifyRecovery({
      attempted,
      message: errorMessage("503 Service Unavailable"),
      hasStreamedOutput: false,
      fallbackCount: 2,
    }),
    { kind: RecoveryKind.RetryTransient, delayMs: 200 },
  );
  assert.deepEqual(
    classifyRecovery({
      attempted,
      message: errorMessage("503 Service Unavailable"),
      hasStreamedOutput: false,
      fallbackCount: 2,
    }),
    { kind: RecoveryKind.RetryTransient, delayMs: 500 },
  );
  assert.deepEqual(
    classifyRecovery({
      attempted,
      message: errorMessage("503 Service Unavailable"),
      hasStreamedOutput: false,
      fallbackCount: 2,
    }),
    { kind: RecoveryKind.SwitchFallback, nextIndex: 1 },
  );
  // Each fallback gets one transient retry before advancing to the next fallback.
  assert.deepEqual(
    classifyRecovery({
      attempted,
      message: errorMessage("429 rate_limit_exceeded"),
      hasStreamedOutput: false,
      fallbackCount: 2,
    }),
    { kind: RecoveryKind.RetryTransient, delayMs: 500 },
  );
  assert.deepEqual(
    classifyRecovery({
      attempted,
      message: errorMessage("429 rate_limit_exceeded"),
      hasStreamedOutput: false,
      fallbackCount: 2,
    }),
    { kind: RecoveryKind.SwitchFallback, nextIndex: 2 },
  );
});
