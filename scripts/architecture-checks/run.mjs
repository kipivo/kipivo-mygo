import { globSync, readFileSync, realpathSync } from "node:fs";
import { isBuiltin } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseSync, Visitor } from "oxc-parser";
import { resolveLocalImport } from "./resolve.mjs";
import { isRouteHandlerImport } from "./web.mjs";

// Allowed production dependencies, without the @kipivo/ prefix.
const dependencies = {
  "apps/api": ["auth", "contract", "db", "protocol"],
  "apps/desktop": ["agent"],
  "apps/relay": ["protocol"],
  "apps/web": ["auth", "contract", "i18n", "ui"],
  "packages/agent": [],
  "packages/auth": ["db"],
  "packages/contract": [],
  "packages/db": [],
  "packages/i18n": [],
  "packages/protocol": [],
  "packages/tsconfig": [],
  "packages/ui": [],
};

const expectedEntries = {
  "apps/api": { "@kipivo/auth": "@kipivo/auth/server", "@kipivo/contract": "@kipivo/contract/api" },
  "apps/web": { "@kipivo/auth": "@kipivo/auth/client", "@kipivo/contract": "@kipivo/contract/api" },
};

const scriptOnlyDevDependencies = new Set(["citty", "picocolors", "semver", "smol-toml", "yaml"]);

// Fine-grained file/layer dependency rules inspired by single-DAG architecture checks.
const layeringRules = {
  "packages/agent": [
    {
      match: (file) => file === "src/config.ts",
      forbidLocal: () => true,
      forbidExternal: (spec) => spec.startsWith("@earendil-works/"),
      reason: "keep config validation free of model SDK and runtime dependencies",
    },
    {
      match: (file) =>
        ["src/spill.ts", "src/recovery.ts", "src/context.ts", "src/jit-instructions.ts"].includes(
          file,
        ),
      forbidLocal: (target) =>
        target === "src/kernel.ts" || target === "src/runner.ts" || target === "src/tools.ts",
      reason: "pure agent helper modules must not depend upward on kernel, runner, or tools",
    },
  ],
  "apps/desktop": [
    {
      match: (file) => file.startsWith("src/shared/"),
      forbidLocal: (target) => target.startsWith("src/features/") || target.startsWith("src/app/"),
      reason: "desktop shared modules must not depend upward on features or app orchestration",
    },
  ],
  "packages/ui": [
    {
      match: () => true,
      forbidExternal: (spec) => spec === "@hugeicons/core-free-icons",
      reason:
        "import individual icon subpaths instead of the root @hugeicons/core-free-icons barrel",
    },
  ],
};

function findImportCycles(graph) {
  const cycles = [];
  const state = new Map();
  const stack = [];
  const reported = new Set();

  function visit(node) {
    state.set(node, 1);
    stack.push(node);
    for (const next of graph.get(node) ?? []) {
      if (!graph.has(next)) continue;
      const nextState = state.get(next) ?? 0;
      if (nextState === 1) {
        const start = stack.indexOf(next);
        const loop = [...stack.slice(start), next];
        const key = loop.slice(0, -1).sort().join("|");
        if (!reported.has(key)) {
          reported.add(key);
          cycles.push(loop.join(" -> "));
        }
      } else if (nextState === 0) {
        visit(next);
      }
    }
    stack.pop();
    state.set(node, 2);
  }

  for (const node of [...graph.keys()].sort()) {
    if ((state.get(node) ?? 0) === 0) visit(node);
  }
  return cycles;
}

function isBrowserCompatible(unit, file) {
  switch (unit) {
    case "apps/desktop":
      return file.startsWith("src/");
    case "apps/web":
      return !file.startsWith("src/server/") && !/\.server\.[cm]?[jt]sx?$/.test(file);
    case "packages/auth":
    case "packages/i18n":
      return !/^src\/(?:server|proxy)(?:[./]|$)/.test(file);
    case "packages/ui":
      return file !== "src/vite.ts";
    default:
      return ["packages/contract", "packages/protocol"].includes(unit);
  }
}

function isServerImport(spec) {
  if (isBuiltin(spec) || spec.startsWith("node:") || spec.startsWith("bun:")) return true;
  return [
    "bun",
    "@earendil-works/pi-agent-core",
    "@earendil-works/pi-ai",
    "@earendil-works/pi-schema",
    "postgres",
    "drizzle-orm",
    "@voidmix/drizzle",
    "@voidmix/intl/server",
    "@kipivo/agent",
    "@kipivo/auth/proxy",
    "@kipivo/db",
    "@kipivo/i18n/server",
    "@orpc/server",
    "@tanstack/react-start/server",
    "better-auth/minimal",
    "better-auth/adapters",
    "@kipivo/ui/vite",
  ].some((name) => spec === name || spec.startsWith(name + "/"));
}

function hasEntry(pkg, spec) {
  const key = "." + spec.slice(pkg.name.length);
  if (typeof pkg.exports === "string") return key === ".";
  return Object.hasOwn(pkg.exports ?? {}, key);
}

function parseModule(file, source) {
  const { program, errors } = parseSync(file, source);
  if (errors.length) throw new Error(`${file}: ${errors[0].message}`);
  const imports = new Map();

  function visit(node) {
    const specifier = node.source ?? node.arguments?.[0] ?? node.expression;
    if (typeof specifier?.value === "string") {
      imports.set(node, specifier.value);
    } else if (specifier?.type === "TemplateLiteral" && !specifier.expressions.length) {
      imports.set(node, specifier.quasis[0].value.cooked);
    }
  }

  new Visitor({
    ImportDeclaration: visit,
    ExportNamedDeclaration: visit,
    ExportAllDeclaration: visit,
    ImportExpression: visit,
    TSImportType: visit,
    TSExternalModuleReference: visit,
    CallExpression(node) {
      if (node.callee.name === "require") visit(node);
    },
  }).visit(program);
  return { program, imports };
}

export function checkWorkspaceArchitecture(root) {
  const errors = [];
  const manifests = globSync("{apps,packages}/*/package.json", { cwd: root }).map((manifest) => ({
    manifest,
    pkg: JSON.parse(readFileSync(path.join(root, manifest), "utf8")),
  }));
  const packages = new Map(manifests.map(({ pkg }) => [pkg.name, pkg]));
  for (const { manifest, pkg } of manifests) {
    const unit = path.dirname(manifest).split(path.sep).join("/");
    const dir = realpathSync.native(path.join(root, unit));
    const isApp = unit.startsWith("apps/");
    const expected = (isApp ? "" : "@kipivo/") + path.basename(unit);
    if (pkg.name !== expected) errors.push(`${manifest}: expected name "${expected}"`);
    if (!dependencies[unit]) {
      errors.push(`${unit}: register allowed dependencies in scripts/architecture-checks/run.mjs`);
      continue;
    }

    const declared = new Set();
    for (const section of [
      "dependencies",
      "optionalDependencies",
      "peerDependencies",
      "devDependencies",
    ]) {
      for (const [name, version] of Object.entries(pkg[section] ?? {})) {
        const production = section !== "devDependencies";
        if (production) declared.add(name);
        if (scriptOnlyDevDependencies.has(name) && (production || unit !== "apps/desktop")) {
          errors.push(`${manifest}: keep "${name}" limited to root/desktop script devDependencies`);
        }
        if (!name.startsWith("@kipivo/")) {
          if (packages.has(name) || version.startsWith("workspace:")) {
            errors.push(`${manifest}: forbidden dependency "${name}"`);
          }
          continue;
        }
        if (production && !dependencies[unit].includes(name.slice("@kipivo/".length))) {
          errors.push(`${manifest}: forbidden dependency "${name}"`);
        }
        if (version !== "workspace:*") {
          errors.push(`${manifest}: use workspace:* for "${name}"`);
        }
      }
    }

    const visited = new Set();
    const localGraph = new Map();
    const unitRules = layeringRules[unit] ?? [];
    for (const relative of globSync("src/**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}", { cwd: dir })) {
      const fullPath = realpathSync.native(path.join(dir, relative));
      const file = path.relative(dir, fullPath).split(path.sep).join("/");
      if (!file.startsWith("src/")) {
        errors.push(`${unit}/${relative}: keep source files inside the package source directory`);
        continue;
      }
      if (visited.has(file)) continue;
      visited.add(file);
      if (
        /\.(test|spec)\.[^.]+$/.test(file) ||
        file.includes("/test-support/") ||
        file === "src/routeTree.gen.ts" ||
        file === "src/bindings.gen.ts"
      )
        continue;
      const localDeps = new Set();
      localGraph.set(file, localDeps);
      const browser = isBrowserCompatible(unit, file);
      const location = `${unit}/${file}`;
      const module = parseModule(file, readFileSync(fullPath, "utf8"));
      for (const [node, raw] of module.imports) {
        const spec = raw.split("?", 1)[0];
        if (spec.startsWith(".") || path.isAbsolute(spec)) {
          const resolved = resolveLocalImport(fullPath, spec);
          const target = path.relative(dir, resolved);
          const local = target.split(path.sep).join("/");
          if (target === ".." || target.startsWith(`..${path.sep}`) || path.isAbsolute(target)) {
            errors.push(`${location}: use a public package entry instead of "${spec}"`);
          } else {
            const isTypeOnly =
              node.type === "TSImportType" ||
              node.importKind === "type" ||
              node.exportKind === "type";
            if (!isTypeOnly && local !== file) localDeps.add(local);
            if (
              browser &&
              !isBrowserCompatible(unit, local) &&
              !(unit === "apps/web" && isRouteHandlerImport(file, local, node, module.program))
            ) {
              errors.push(`${location}: keep the server adapter out of browser code`);
            }
            for (const rule of unitRules) {
              if (rule.match(file) && rule.forbidLocal?.(local)) {
                errors.push(`${location}: forbidden local import "${local}" (${rule.reason})`);
              }
            }
          }
          continue;
        }
        if (packages.has(spec.split("/")[0])) {
          errors.push(`${location}: applications cannot be imported as packages`);
        }
        const workspace = spec.match(/^@kipivo\/[^/]+/)?.[0];
        if (workspace && !declared.has(workspace)) {
          errors.push(`${location}: undeclared dependency "${workspace}"`);
        } else if (
          workspace &&
          packages.has(workspace) &&
          !hasEntry(packages.get(workspace), spec)
        ) {
          errors.push(`${location}: use a public package entry instead of "${spec}"`);
        }
        const entry = expectedEntries[unit]?.[workspace];
        const proxy = spec === "@kipivo/auth/proxy" && (unit === "apps/api" || unit === "apps/web");
        if (entry && spec !== entry && !proxy) {
          errors.push(`${location}: use ${entry} instead of "${spec}"`);
        }
        if (spec === "@kipivo/i18n/web" && unit !== "apps/web") {
          errors.push(
            `${location}: use the current application's message catalog instead of "${spec}"`,
          );
        }
        if (spec.startsWith("@tauri-apps/")) {
          errors.push(`${location}: Tauri imports are not used in this MyGo workspace ("${spec}")`);
        }
        const pkgRoot = spec.startsWith("@") ? spec.split("/", 2).join("/") : spec.split("/", 1)[0];
        if (scriptOnlyDevDependencies.has(pkgRoot)) {
          errors.push(
            `${location}: keep "${pkgRoot}" inside workspace/desktop scripts, not "${unit}/src"`,
          );
        }
        if (browser && isServerImport(spec)) {
          errors.push(`${location}: runtime-specific import "${spec}"`);
        }
        for (const rule of unitRules) {
          if (rule.match(file) && rule.forbidExternal?.(spec)) {
            errors.push(`${location}: forbidden import "${spec}" (${rule.reason})`);
          }
        }
      }
    }
    for (const cycle of findImportCycles(localGraph)) {
      errors.push(`${unit}: circular module import (${cycle})`);
    }
  }
  return errors;
}

export function runArchitectureChecks(root = path.resolve(import.meta.dirname, "../..")) {
  const errors = checkWorkspaceArchitecture(root);
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
    return false;
  }
  console.log("Architecture checks passed.");
  return true;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runArchitectureChecks();
}
