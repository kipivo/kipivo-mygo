import { readFile } from "node:fs/promises";

export function parseGoModVersion(source) {
  const match = /^go\s+(\S+)/m.exec(source);
  if (!match) {
    throw new Error("Could not find a Go version directive in go.mod");
  }
  return match[1];
}

export async function readGoModVersion(goModPath = "../../go.mod") {
  return parseGoModVersion(await readFile(goModPath, "utf8"));
}

function expectedGoSettings(target) {
  if (!target?.go) {
    throw new Error("A resolved desktop target is required");
  }
  return new Map([
    ["-buildmode", "exe"],
    ["-compiler", "gc"],
    ["-trimpath", "true"],
    ...Object.entries(target.go),
  ]);
}

export function verifyGoBuildInfo({ buildInfo, goModVersion, target }) {
  const mismatches = [];
  function expect(field, expected, actual) {
    if (actual === expected) return;
    mismatches.push({
      field,
      expected,
      actual: actual ?? null,
      message: `Expected ${field}=${expected}, got ${actual ?? "missing"}`,
    });
  }

  expect("GoVersion", "go" + goModVersion, buildInfo?.GoVersion);
  expect("Path", "kipivo-mygo/apps/desktop", buildInfo?.Path);
  expect("Main.Path", "kipivo-mygo", buildInfo?.Main?.Path);

  // The pinned toolchain has a closed set of release settings. A newly
  // recorded setting must be reviewed before it can enter the archive.
  const allowed = expectedGoSettings(target);
  const settings = new Map();
  const extra = [];
  for (const entry of Array.isArray(buildInfo?.Settings) ? buildInfo.Settings : []) {
    const key = entry?.Key;
    if (!allowed.has(key) || settings.has(key)) {
      extra.push({
        field: key,
        expected: null,
        actual: entry?.Value,
        message: `Unexpected or duplicate Go build setting: ${key}`,
      });
      continue;
    }
    settings.set(key, entry.Value);
  }
  for (const [key, expected] of allowed) expect(key, expected, settings.get(key));
  mismatches.push(...extra);

  return { ok: mismatches.length === 0, mismatches };
}

export function assertGoBuildInfo(params) {
  const result = verifyGoBuildInfo(params);
  if (!result.ok) {
    throw new Error(
      "Desktop Go build info failed contract verification:\n- " +
        result.mismatches.map((item) => item.message).join("\n- "),
    );
  }
}
