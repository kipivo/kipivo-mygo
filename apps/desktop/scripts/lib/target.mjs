export const DESKTOP_HELPERS = Object.freeze(["node", "rg", "kipivo-core"]);

export class UnsupportedTargetError extends Error {
  constructor(platform, arch) {
    super(`The desktop host requires macOS arm64 or x64 (got ${platform}/${arch})`);
    this.name = "UnsupportedTargetError";
  }
}

export function resolveDesktopTarget(platform = process.platform, arch = process.arch) {
  if (platform !== "darwin" || (arch !== "arm64" && arch !== "x64")) {
    throw new UnsupportedTargetError(platform, arch);
  }
  const goArch = arch === "x64" ? "amd64" : "arm64";
  const go = Object.freeze({
    CGO_ENABLED: "0",
    GOOS: "darwin",
    GOARCH: goArch,
    ...(arch === "x64" ? { GOAMD64: "v1" } : { GOARM64: "v8.0" }),
  });
  return Object.freeze({
    platform: "darwin",
    arch,
    go,
    machArch: arch === "x64" ? "x86_64" : "arm64",
    rustTriple: (arch === "x64" ? "x86_64" : "aarch64") + "-apple-darwin",
    zipTag: "macOS-" + arch,
  });
}
