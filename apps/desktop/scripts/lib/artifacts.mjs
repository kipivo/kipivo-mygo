import { execFileSync } from "node:child_process";
import { constants } from "node:fs";
import { access, lstat } from "node:fs/promises";
import { basename } from "node:path";
import { verifyArchitecture } from "./architecture.mjs";
import { helperVersions } from "./release.mjs";

export async function validArtifact(file, { executable = false } = {}) {
  try {
    const stat = await lstat(file);
    if (!stat.isFile() || !stat.size) return false;
    await access(file, constants.R_OK | (executable ? constants.X_OK : 0));
    return true;
  } catch {
    return false;
  }
}

const versionLines = new Map([
  ["kipivo-agent", "kipivo-agent " + helperVersions["kipivo-agent"]],
  ["rg", "ripgrep " + helperVersions.rg],
  ["kipivo-core", "kipivo-core " + helperVersions["kipivo-core"]],
]);

export function assertHelperVersion(name, output) {
  const expected = versionLines.get(name);
  const line = output.split(/\r?\n/, 1)[0].trim();
  const version = name === "rg" ? line.replace(/ \(rev [0-9a-f]+\)$/, "") : line;
  if (!expected || version !== expected) throw new Error("Unexpected runtime version of " + name);
}

export async function verifyHelper(file, target) {
  const name = basename(file, ".exe");
  if (!(await validArtifact(file, { executable: true }))) {
    throw new Error("Missing or invalid desktop helper " + name);
  }
  verifyArchitecture(file, target);
  const output = execFileSync(file, ["--version"], {
    encoding: "utf8",
    timeout: 10000,
    maxBuffer: 64 << 10,
    env:
      target.platform === "win32"
        ? { SystemRoot: process.env.SystemRoot }
        : { PATH: "/usr/bin:/bin" },
  });
  assertHelperVersion(name, output);
}
