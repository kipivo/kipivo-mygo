import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCargo } from "../../../scripts/workspace/rust.mjs";
import { GoPurpose, planGo, readGoRoot, runGo } from "./lib/go.mjs";
import { helperNotices } from "./lib/release.mjs";
import { resolveDesktopTarget } from "./lib/target.mjs";

async function notices(dir) {
  const files = (await readdir(dir, { withFileTypes: true }))
    .filter((f) => f.isFile() && /^(licen[cs]e|copying|notice)([.-]|$)/i.test(f.name))
    .map((f) => f.name)
    .sort();
  return (await Promise.all(files.map((f) => readFile(join(dir, f), "utf8")))).join("\n").trim();
}

const root = fileURLToPath(new URL("../../../", import.meta.url));
const react = join(root, "packages/ui/node_modules/react");

async function jsNotices(filter) {
  // Include the worker's production dependencies through the workspace link.
  const list = JSON.parse(
    execFileSync("bun", ["pm", "licenses", "--prod", "--json", "--long", "--filter", filter], {
      encoding: "utf8",
      maxBuffer: 8 << 20,
    }),
  );
  const entries = Object.values(list).flat();
  const sections = [];
  // Some npm tarballs declare a license in package.json without including a file.
  const standard = {
    MIT: (await notices(react)).split("Permission is hereby granted")[1],
    "Apache-2.0": await notices(entries.find((e) => e.name === "@aws-sdk/core").paths[0]),
  };
  for (const { name, versions, paths, license, author } of entries) {
    const texts = new Set();
    for (const dir of paths) {
      let body = await notices(dir);
      if (!body && standard[license] && author) {
        const terms =
          license === "MIT" ? "Permission is hereby granted" + standard.MIT : standard[license];
        body = "Copyright (c) " + author + "\n\n" + terms;
      }
      if (!body) throw new Error("License text missing for " + name);
      texts.add(body);
    }
    sections.push([name + " " + versions.join(", ") + " (" + license + ")", ...texts].join("\n\n"));
  }
  return sections.sort();
}

function desktopModules(cwd) {
  const target = resolveDesktopTarget();
  const format =
    "{{if and .Module (not .Module.Main)}}{{.Module.Path}} {{.Module.Version}}|{{.Module.Dir}}{{end}}";
  const modules = runGo(
    planGo({ target, purpose: GoPurpose.CHECK, args: ["list", "-deps", "-f", format, "."] }),
    { capture: true, cwd },
  ).trim();
  return { modules, root: readGoRoot({ target }) };
}

async function goNotices({ modules, root }) {
  // Homebrew installs LICENSE one level above its libexec GOROOT.
  const terms = await readFile(join(root, "LICENSE"), "utf8").catch((error) => {
    if (error.code !== "ENOENT" || !root.endsWith("/libexec")) throw error;
    return readFile(join(root, "..", "LICENSE"), "utf8");
  });
  const sections = ["Go\n\n" + terms];
  for (const item of new Set(modules.split(/\r?\n/).filter(Boolean))) {
    const [name, dir] = item.split("|");
    const body = await notices(dir);
    if (!body) throw new Error("License text missing for " + name);
    sections.push(name + "\n\n" + body);
  }
  return sections.sort();
}

async function rustNotices() {
  const meta = JSON.parse(
    runCargo(
      [
        "metadata",
        "--manifest-path",
        join(root, "Cargo.toml"),
        "--locked",
        "--format-version",
        "1",
      ],
      { capture: true },
    ),
  );
  const mitTerms = (await notices(react)).split("Permission is hereby granted")[1];
  const sections = [];
  for (const pkg of meta.packages) {
    if (!pkg.source) continue;
    const dir = dirname(pkg.manifest_path);
    let body = await notices(dir);
    if (!body && pkg.license?.includes("MIT")) {
      const owner = pkg.authors?.length ? pkg.authors.join(", ") : pkg.name;
      body = "Copyright (c) " + owner + "\n\nPermission is hereby granted" + mitTerms;
    }
    if (!body) throw new Error("License text missing for Rust crate " + pkg.name);
    // The bindings' licenses do not cover their bundled native sources.
    if (pkg.name === "libgit2-sys") {
      sections.push("libgit2\n\n" + (await readFile(join(dir, "libgit2/COPYING"), "utf8")));
      sections.push(
        "reftable\n\n" + (await readFile(join(dir, "libgit2/deps/reftable/LICENSE"), "utf8")),
      );
    }
    if (pkg.name === "libz-sys") {
      sections.push("zlib\n\n" + (await readFile(join(dir, "src/zlib/LICENSE"), "utf8")));
    }
    sections.push(
      [pkg.name + " " + pkg.version + " (" + (pkg.license ?? "unknown") + ")", body].join("\n\n"),
    );
  }
  return sections.sort();
}

export async function writeNotices(dir, { runtime, host, terminal }) {
  await mkdir(dir, { recursive: true });
  for (const name of Object.values(helperNotices)) {
    await copyFile(join(runtime, name), join(dir, name + ".txt"));
  }
  const entries = [
    ...(await goNotices(terminal ?? desktopModules(host))),
    ...(await rustNotices()),
    ...(await jsNotices(terminal ? "@kipivo/agent" : "desktop")),
  ];
  await writeFile(
    join(dir, "THIRD-PARTY.txt"),
    entries.join("\n\n" + "=".repeat(72) + "\n\n") + "\n",
  );
}
