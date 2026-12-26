import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "vitest";
import { checkWorkspaceArchitecture } from "./run.mjs";

function writeFiles(root, files) {
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(root, relative);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content, null, 2));
  }
}

function check(t, unit, manifest, sources = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "kipivo-arch-"));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const files = { [`${unit}/package.json`]: manifest };
  for (const [relative, content] of Object.entries(sources)) {
    files[`${unit}/${relative}`] = content;
  }
  writeFiles(root, files);
  return checkWorkspaceArchitecture(root);
}

test("workspace passes architecture checks", () => {
  assert.deepEqual(checkWorkspaceArchitecture(path.resolve(import.meta.dirname, "../..")), []);
});

test("enforces package naming and allowed dependencies", (t) => {
  const errors = check(t, "apps/web", {
    name: "wrong",
    dependencies: { "@kipivo/db": "workspace:*" },
  });
  assert(errors.some((e) => e.includes('expected name "web"')));
  assert(errors.some((e) => e.includes('forbidden dependency "@kipivo/db"')));
});

test("blocks server and agent imports inside desktop WebView code", (t) => {
  const errors = check(
    t,
    "apps/desktop",
    { name: "desktop", dependencies: { "@kipivo/agent": "workspace:*" } },
    {
      "src/bad-node.ts": 'import { readFile } from "node:fs/promises";\nexport { readFile };',
      "src/bad-agent.ts": 'import "@kipivo/agent/worker";',
      "src/bad-lazy.ts": 'void import("@kipivo/agent/worker?raw");',
      "src/bad-path.ts": 'import "../../../packages/agent/src/runner.js";',
      "src/bad-pi.ts": 'import "@earendil-works/pi-ai/api/openai-completions";',
      "src/bad-tauri.ts": 'import { invoke } from "@tauri-apps/api/core";\nexport { invoke };',
    },
  );
  assert(errors.some((e) => e.includes("src/bad-node.ts") && e.includes("runtime-specific")));
  for (const file of ["bad-agent", "bad-lazy", "bad-pi"]) {
    assert(errors.some((e) => e.includes(file) && e.includes("runtime-specific")));
  }
  assert(errors.some((e) => e.includes("bad-path") && e.includes("public package entry")));
  assert(errors.some((e) => e.includes("src/bad-tauri.ts") && e.includes("Tauri imports")));
});

test("the Node worker owns Pi and cannot reach into desktop sources", (t) => {
  const errors = check(
    t,
    "packages/agent",
    { name: "@kipivo/agent" },
    {
      "src/runner.ts": 'import "node:readline";\nimport "@earendil-works/pi-agent-core";',
      "src/bad.ts": 'import "../../../apps/desktop/src/controller.js";',
    },
  );
  assert.equal(errors.length, 1);
  assert.match(errors[0], /bad\.ts: use a public package entry/);
});

test("blocks forbidden server imports inside web browser code and requires public entries", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "kipivo-arch-"));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  writeFiles(root, {
    "packages/auth/package.json": {
      name: "@kipivo/auth",
      exports: { "./client": "./src/client.ts", "./server": "./src/server.ts" },
    },
    "apps/web/package.json": {
      name: "web",
      dependencies: { "@kipivo/auth": "workspace:*" },
    },
    "apps/web/src/page.tsx": 'import { auth } from "@kipivo/auth/server";\nexport { auth };',
    "apps/web/src/escape.tsx": 'import x from "../../api/src/index.js";\nexport { x };',
  });
  const errors = checkWorkspaceArchitecture(root);
  assert(errors.some((e) => e.includes("use @kipivo/auth/client")));
  assert(errors.some((e) => e.includes("use a public package entry")));
});

test("keeps the RPC client independent of server procedures and credentials", (t) => {
  const errors = check(
    t,
    "packages/rpc",
    {
      name: "@kipivo/rpc",
      dependencies: { "@kipivo/auth": "workspace:*", "@kipivo/db": "workspace:*" },
    },
    {
      "src/client.ts": 'export * from "./server.js"; import "./server/base.js";',
      "src/paths.ts":
        'import "@kipivo/db"; import "@kipivo/auth/server"; import "@orpc/server/fetch";',
      "src/server.ts": 'import "./server/base.js";',
      "src/server/base.ts":
        'import "node:crypto"; import "@kipivo/auth/server"; import "@kipivo/db";',
    },
  );
  assert.equal(errors.filter((e) => e.includes("client.ts: keep the server adapter")).length, 2);
  for (const spec of ["@kipivo/db", "@kipivo/auth/server", "@orpc/server/fetch"]) {
    assert(errors.some((e) => e.includes(`paths.ts: runtime-specific import "${spec}"`)));
  }
  assert.equal(errors.length, 5);
});

test("requires the client entry for Web and the server entry for the API", (t) => {
  for (const [name, entry, other] of [
    ["web", "client", "server"],
    ["api", "server", "client"],
  ]) {
    const errors = check(
      t,
      `apps/${name}`,
      { name, dependencies: { "@kipivo/rpc": "workspace:*" } },
      {
        "src/ok.ts": `import "@kipivo/rpc/${entry}";`,
        "src/bad.ts": `import "@kipivo/rpc/${other}";`,
      },
    );
    assert(!errors.some((e) => e.includes("ok.ts")));
    assert(errors.some((e) => e.includes(`bad.ts: use @kipivo/rpc/${entry}`)));
  }
});

test("keeps script-only CLI libraries restricted to workspace and desktop devDependencies", (t) => {
  const errors = check(
    t,
    "apps/web",
    { name: "web", devDependencies: { citty: "catalog:dev", "smol-toml": "catalog:dev" } },
    {
      "src/bad-cli.ts": 'import { defineCommand } from "citty";\nexport { defineCommand };',
      "src/bad-toml.ts": 'import { parse } from "smol-toml";\nexport { parse };',
    },
  );
  assert(errors.some((e) => e.includes('keep "citty" limited to root/desktop')));
  assert(errors.some((e) => e.includes('keep "smol-toml" limited to root/desktop')));
  assert(errors.some((e) => e.includes('keep "citty" inside workspace/desktop scripts')));
  assert(errors.some((e) => e.includes('keep "smol-toml" inside workspace/desktop scripts')));
});

test("detects intra-package circular imports and enforces fine-grained layering rules", (t) => {
  const agentErrors = check(
    t,
    "packages/agent",
    { name: "@kipivo/agent" },
    {
      "src/a.ts": 'import { b } from "./b.js";\nexport const a = b;',
      "src/b.ts": 'import { a } from "./a.js";\nexport const b = a;',
      "src/config.ts": 'import "@earendil-works/pi-ai";\nexport const cfg = 1;',
      "src/spill.ts": 'import { k } from "./kernel.js";\nexport const s = k;',
      "src/masking.ts": 'import { t } from "./tools.js";\nexport const m = t;',
      "src/tools.ts": "export const t = 1;",
      "src/kernel.ts": "export const k = 1;",
    },
  );
  assert(agentErrors.some((e) => e.includes("circular module import")));
  assert(agentErrors.some((e) => e.includes("src/config.ts") && e.includes("forbidden import")));
  assert(
    agentErrors.some((e) => e.includes("src/spill.ts") && e.includes("forbidden local import")),
  );
  assert(
    agentErrors.some((e) => e.includes("src/masking.ts") && e.includes("forbidden local import")),
  );

  const desktopErrors = check(
    t,
    "apps/desktop",
    { name: "desktop" },
    {
      "src/shared/helper.ts": 'import { view } from "../features/view.js";\nexport const h = view;',
      "src/features/view.ts": "export const view = 1;",
    },
  );
  assert(
    desktopErrors.some(
      (e) => e.includes("src/shared/helper.ts") && e.includes("forbidden local import"),
    ),
  );
});

test("enforces complete workspace manifest closure in pruned Dockerfiles", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "kipivo-arch-"));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  writeFiles(root, {
    "packages/protocol/package.json": { name: "@kipivo/protocol" },
    "packages/rpc/package.json": {
      name: "@kipivo/rpc",
      dependencies: { "@kipivo/protocol": "workspace:*" },
    },
    "apps/web/package.json": { name: "web", dependencies: { "@kipivo/rpc": "workspace:*" } },
    "docker/Dockerfile.web": [
      "FROM oven/bun:1.5.0-slim AS build",
      "COPY package.json bun.lock ./",
      "COPY packages/rpc/package.json packages/rpc/package.json",
      "COPY apps/web/package.json apps/web/package.json",
      "RUN bun install --frozen-lockfile --ignore-scripts",
      "COPY apps/web apps/web",
    ].join("\n"),
  });
  const errors = checkWorkspaceArchitecture(root);
  assert(
    errors.some(
      (e) =>
        e.includes("docker/Dockerfile.web") &&
        e.includes('pruned workspace "packages/rpc" requires "packages/protocol/package.json"'),
    ),
  );
});
