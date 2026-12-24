import { execFileSync } from "node:child_process";
import { openSync, closeSync, readSync } from "node:fs";
import { basename } from "node:path";

// Each desktop archive is for one architecture. Running a helper successfully
// is insufficient on Macs that can transparently translate Intel executables.
export function verifyArchitecture(file, target, { gui = false } = {}) {
  if (target.platform === "win32") return verifyWindowsExecutable(file, gui);
  const arch = execFileSync("/usr/bin/lipo", ["-archs", file], { encoding: "utf8" }).trim();
  if (arch !== target.machArch) {
    throw new Error(`${basename(file)} requires Mach-O ${target.machArch}, got ${arch}`);
  }
}

// Read only the DOS stub and the PE fields needed for AMD64, PE32+ and GUI.
function verifyWindowsExecutable(file, gui) {
  const fd = openSync(file, "r");
  const dos = Buffer.alloc(64),
    pe = Buffer.alloc(96);
  try {
    if (
      readSync(fd, dos, 0, dos.length, 0) !== dos.length ||
      dos.readUInt16LE() !== 0x5a4d ||
      readSync(fd, pe, 0, pe.length, dos.readUInt32LE(60)) !== pe.length ||
      pe.readUInt32LE() !== 0x4550 ||
      pe.readUInt16LE(4) !== 0x8664 ||
      pe.readUInt16LE(24) !== 0x20b ||
      (gui && pe.readUInt16LE(92) !== 2)
    ) {
      throw new Error(
        basename(file) + " requires a Windows x64 " + (gui ? "GUI " : "") + "executable",
      );
    }
  } finally {
    closeSync(fd);
  }
}
