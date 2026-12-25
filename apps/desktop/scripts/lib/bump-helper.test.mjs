import assert from "node:assert/strict";
import { test } from "vitest";
import {
  parseNodeShasums,
  parseRipgrepSha256,
  updateMiseNodeVersion,
  updateReleaseCatalog,
} from "./bump-helper.mjs";

const sampleCatalog = {
  buildNumber: 2,
  node: "24.24.0",
  ripgrep: "16.0.0",
  targets: {
    "aarch64-apple-darwin": {
      nodePlatform: "darwin-arm64",
      node: "a".repeat(64),
      rg: "b".repeat(64),
    },
    "x86_64-pc-windows-msvc": { nodePlatform: "win-x64", node: "c".repeat(64), rg: "d".repeat(64) },
  },
};

test("parses Node SHASUMS256 and updates release catalog plus mise.toml", () => {
  const h1 = "1".repeat(64);
  const h2 = "2".repeat(64);
  const shasums = [
    `${h1}  node-v24.25.0-darwin-arm64.tar.gz`,
    `${h2}  node-v24.25.0-win-x64.zip`,
  ].join("\n");
  const nodeHashes = parseNodeShasums(shasums, "24.25.0", sampleCatalog.targets);
  const rgHash = parseRipgrepSha256(
    `${"3".repeat(64)}  ripgrep-16.1.0-aarch64-apple-darwin.tar.gz`,
  );
  const next = updateReleaseCatalog(sampleCatalog, {
    nodeVersion: "24.25.0",
    nodeHashes,
    ripgrepVersion: "16.1.0",
    rgHashes: { "aarch64-apple-darwin": rgHash, "x86_64-pc-windows-msvc": "4".repeat(64) },
    bumpBuild: true,
  });

  assert.equal(next.buildNumber, 3);
  assert.equal(next.node, "24.25.0");
  assert.equal(next.ripgrep, "16.1.0");
  assert.equal(next.targets["aarch64-apple-darwin"].node, h1);
  assert.equal(next.targets["x86_64-pc-windows-msvc"].node, h2);
  assert.equal(next.targets["aarch64-apple-darwin"].rg, rgHash);

  const mise = updateMiseNodeVersion('[tools]\nnode = "24.24.0"\ngo = "1.27.3"\n', "24.25.0");
  assert.equal(mise, '[tools]\nnode = "24.25.0"\ngo = "1.27.3"\n');
});
