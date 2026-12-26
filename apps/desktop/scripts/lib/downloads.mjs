import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { rename } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";

export async function sha256(file) {
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  return digest.digest("hex");
}

async function verify(file, hash) {
  if ((await sha256(file)) !== hash)
    throw new Error("Runtime checksum mismatch. Remove " + file + " and rebuild.");
}

export async function verifiedArchive(release, directory, temp) {
  const file = join(directory, release.archive);
  try {
    await verify(file, release.hash);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    console.log("Downloading " + release.archive);
    const response = await fetch(release.url, {
      // GitHub releases redirect to signed asset URLs. Only publish verified bytes.
      redirect: release.url.startsWith("https://github.com/") ? "follow" : "error",
      signal: AbortSignal.timeout(180_000),
    });
    if (!response.ok || !response.body)
      throw new Error(release.archive + " download failed with HTTP " + response.status);
    const pending = join(temp, release.archive);
    await pipeline(response.body, createWriteStream(pending, { flags: "wx" }));
    await verify(pending, release.hash);
    await rename(pending, file);
  }
  return file;
}

export async function extractTool(release, directory, temp) {
  const file = await verifiedArchive(release, directory, temp);
  const files = release.license ? [release.binary, release.license] : [release.binary];
  // Linux usually ships GNU tar, which cannot extract the pinned Bun ZIP.
  if (process.platform === "linux" && file.endsWith(".zip")) {
    execFileSync("unzip", ["-q", file, ...files, "-d", temp]);
  } else {
    execFileSync("tar", ["-xf", file, "-C", temp, ...files]);
  }
  return {
    binary: join(temp, release.binary),
    license: release.license ? join(temp, release.license) : undefined,
  };
}
