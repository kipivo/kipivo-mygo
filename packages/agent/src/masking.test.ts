import assert from "node:assert/strict";
import type { AssistantMessage, Message } from "@earendil-works/pi-ai";
import { test } from "vitest";
import {
  maskMessages,
  SECRET_PLACEHOLDER_PREFIX,
  SecretVault,
  unmaskAssistantMessage,
} from "./masking.js";

function syntheticAnthropicKey() {
  return "sk-" + "ant-api03-" + "aB9_".repeat(12);
}

function syntheticGithubToken() {
  return "gh" + "p_" + "9xK2mP4qR7vL".repeat(3) + "AbCd";
}

function syntheticAwsKey() {
  return "AK" + "IA" + "IOSFODNN7EXAMPLE";
}

function syntheticPemKey() {
  return [
    "-----BEGIN " + "EC PRIVATE KEY-----",
    "MHcCAQEEII8bSyntheticKeyPayload0123456789abcdef==",
    "-----END " + "EC PRIVATE KEY-----",
  ].join("\n");
}

function syntheticJwt() {
  return [
    "eyJhbGciOiJIUzI1NiJ9",
    "eyJzdWIiOiJ1c2VyXzEyMyIsInJvbGUiOiJhZG1pbiJ9",
    "SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
  ].join(".");
}

test("SecretVault deterministically masks inline credentials, PEM keys, JWTs and URL passwords while preserving ordinary code", () => {
  const vault = new SecretVault();
  const anthropic = syntheticAnthropicKey();
  const github = syntheticGithubToken();
  const aws = syntheticAwsKey();
  const pem = syntheticPemKey();
  const jwt = syntheticJwt();
  const dbPass = "s3cr$t$&Pass_99!";

  const source = [
    `const apiUrl = "https://api.example.com/v1";`,
    `const commit = "a5cacd8dcb56a25e4fea37810310f6bafe1419d8";`,
    `const keyA = "${anthropic}";`,
    `const keyA2 = "${anthropic}";`,
    `const gh = "${github}";`,
    `const aws = "${aws}";`,
    `const token = "${jwt}";`,
    `const db = "postgres://kipivo:${dbPass}@db.internal:5432/prod";`,
    pem,
  ].join("\n");

  const masked = vault.maskText(source);
  assert.equal(vault.size, 6);
  for (const secret of [anthropic, github, aws, pem, jwt, dbPass]) {
    assert.equal(masked.includes(secret), false);
  }
  assert.ok(masked.includes(`const apiUrl = "https://api.example.com/v1";`));
  assert.ok(masked.includes(`const commit = "a5cacd8dcb56a25e4fea37810310f6bafe1419d8";`));
  assert.ok(masked.includes("postgres://kipivo:__KIPIVO_SECRET_"));
  assert.ok(masked.includes("@db.internal:5432/prod"));

  // Identical secrets reuse the same placeholder and re-masking is idempotent.
  const lines = masked.split("\n");
  const firstMatch = lines[2]?.match(/__KIPIVO_SECRET_\d+__/)?.[0];
  const secondMatch = lines[3]?.match(/__KIPIVO_SECRET_\d+__/)?.[0];
  assert.ok(firstMatch && firstMatch === secondMatch);
  assert.equal(vault.maskText(masked), masked);

  // Unmasking restores literal replacement characters like $& without RegExp expansion.
  assert.equal(vault.unmaskText(masked), source);
});

test("StreamUnmasker restores placeholders across arbitrary chunk boundaries including single-byte splits", () => {
  const vault = new SecretVault();
  const secret1 = syntheticAnthropicKey() + "_";
  const secret2 = syntheticGithubToken();
  const masked = vault.maskText(
    `Header ${secret1} middle_snake_case ${secret2} trailing_underscore_`,
  );
  assert.ok(masked.includes(SECRET_PLACEHOLDER_PREFIX));

  // Split at every possible 1-character, 2-character, and 7-character boundary.
  for (const step of [1, 2, 3, 7, 13, 19]) {
    const unmasker = vault.createStreamUnmasker();
    let out = "";
    for (let i = 0; i < masked.length; i += step) {
      out += unmasker.push(masked.slice(i, i + step));
    }
    out += unmasker.flush();
    assert.equal(
      out,
      `Header ${secret1} middle_snake_case ${secret2} trailing_underscore_`,
      `failed at chunk size ${step}`,
    );
  }
});

test("maskMessages and unmaskAssistantMessage protect tool args and preserve cryptographic block signatures", () => {
  const vault = new SecretVault();
  const secret = syntheticAnthropicKey();

  const assistant: AssistantMessage = {
    role: "assistant",
    api: "anthropic-messages",
    provider: "kipivo",
    model: "claude",
    timestamp: 1,
    stopReason: "toolUse",
    usage: {
      input: 10,
      output: 10,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 20,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    content: [
      {
        type: "thinking",
        thinking: `Inspecting ${secret}`,
        thinkingSignature: "sig-thinking-keep-exact",
      },
      {
        type: "thinking",
        thinking: "",
        thinkingSignature: secret,
        redacted: true,
      },
      {
        type: "text",
        text: `Updating config with ${secret}`,
        textSignature: "sig-text-keep-exact",
      },
      {
        type: "toolCall",
        id: "call_1",
        name: "edit",
        thoughtSignature: "sig-thought-keep-exact",
        arguments: {
          path: "config.ts",
          before: `token = "${secret}"`,
          after: `token = process.env.TOKEN ?? "${secret}"`,
        },
      },
    ],
  };

  const messages: Message[] = [
    { role: "user", content: `Fix config: ${secret}`, timestamp: 0 },
    assistant,
    {
      role: "toolResult",
      toolCallId: "call_1",
      toolName: "read",
      isError: false,
      timestamp: 2,
      content: [{ type: "text", text: `Loaded ${secret}` }],
    },
  ];

  const { messages: masked, changed } = maskMessages(messages, vault);
  assert.equal(changed, true);

  // Redacted thinking signature is preserved untouched while plaintext fields are masked.
  const maskedAssistant = masked[1] as AssistantMessage;
  const redactedBlock = maskedAssistant.content[1];
  assert.ok(redactedBlock?.type === "thinking" && redactedBlock.thinkingSignature === secret);

  const withoutRedactedSig = JSON.stringify({
    user: masked[0],
    thinking0: maskedAssistant.content[0],
    text: maskedAssistant.content[2],
    toolCall: maskedAssistant.content[3],
    toolResult: masked[2],
  });
  assert.equal(withoutRedactedSig.includes(secret), false);

  const restored = unmaskAssistantMessage(maskedAssistant, vault);
  assert.deepEqual(restored, assistant);
});
