import assert from "node:assert/strict";
import { test } from "vitest";
import {
  parseBunShasums,
  parseRipgrepSha256,
  updateMiseBunVersion,
  updateReleaseCatalog,
} from "./bump-helper.mjs";

const sampleCatalog = {
  buildNumber: 2,
  bun: "1.5.0",
  ripgrep: "16.0.0",
  targets: {
    "aarch64-apple-darwin": {
      bunPlatform: "darwin-aarch64",
      bun: "a".repeat(64),
      rg: "b".repeat(64),
    },
    "x86_64-pc-windows-msvc": {
      bunPlatform: "windows-x64",
      bun: "c".repeat(64),
      rg: "d".repeat(64),
    },
  },
};

test("refreshes terminal checksums without enabling Linux desktop builds", () => {
  const triple = "x86_64-unknown-linux-gnu";
  const catalog = {
    ...sampleCatalog,
    terminalTargets: {
      [triple]: { bunPlatform: "linux-x64-baseline", bun: "a".repeat(64), rg: "b".repeat(64) },
    },
  };
  const next = updateReleaseCatalog(catalog, {
    bunVersion: "1.5.1",
    bunHashes: { [triple]: "d".repeat(64) },
  });
  assert.equal(next.terminalTargets[triple].bun, "d".repeat(64));
  assert.equal(next.targets[triple], undefined);
});

test("parses Bun SHASUMS256 and updates release catalog plus mise.toml", () => {
  const h1 = "1".repeat(64);
  const h2 = "2".repeat(64);
  const shasums = [`${h1}  bun-darwin-aarch64.zip`, `${h2}  bun-windows-x64.zip`].join("\n");
  const bunHashes = parseBunShasums(shasums, "1.5.1", sampleCatalog.targets);
  const rgHash = parseRipgrepSha256(
    `${"3".repeat(64)}  ripgrep-16.1.0-aarch64-apple-darwin.tar.gz`,
  );
  const next = updateReleaseCatalog(sampleCatalog, {
    bunVersion: "1.5.1",
    bunHashes,
    ripgrepVersion: "16.1.0",
    rgHashes: { "aarch64-apple-darwin": rgHash, "x86_64-pc-windows-msvc": "4".repeat(64) },
    bumpBuild: true,
  });

  assert.equal(next.buildNumber, 3);
  assert.equal(next.bun, "1.5.1");
  assert.equal(next.ripgrep, "16.1.0");
  assert.equal(next.targets["aarch64-apple-darwin"].bun, h1);
  assert.equal(next.targets["x86_64-pc-windows-msvc"].bun, h2);
  assert.equal(next.targets["aarch64-apple-darwin"].rg, rgHash);

  const mise = updateMiseBunVersion(
    '[tools]\nnode = "24.24.0"\nbun = "1.5.0"\ngo = "1.27.3"\n',
    "1.5.1",
  );
  assert.equal(mise, '[tools]\nnode = "24.24.0"\nbun = "1.5.1"\ngo = "1.27.3"\n');
});
