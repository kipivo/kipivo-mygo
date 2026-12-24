import { execFileSync } from "node:child_process";
import { basename } from "node:path";

// Each desktop archive is for one architecture. Running a helper successfully
// is insufficient on Macs that can transparently translate Intel executables.
export function verifyArchitecture(file, target) {
  const arch = execFileSync("/usr/bin/lipo", ["-archs", file], { encoding: "utf8" }).trim();
  if (arch !== target.machArch) {
    throw new Error(`${basename(file)} requires Mach-O ${target.machArch}, got ${arch}`);
  }
}
