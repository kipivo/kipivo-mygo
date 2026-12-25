import { randomBytes } from "node:crypto";
import { watch } from "node:fs";
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";
import { buildAgent, stageBunCompiler } from "./agent.mjs";
import { validArtifact } from "./lib/artifacts.mjs";
import { GoPurpose, planGo, spawnGo, waitForGoProcess } from "./lib/go.mjs";
import { bundleLayout } from "./lib/release.mjs";
import { resolveDesktopTarget } from "./lib/target.mjs";

const agentSourceDir = fileURLToPath(new URL("../../../packages/agent/src", import.meta.url));

// Only publish complete executables. A compile error must never replace the last good worker.
async function workerWatch(directory, target, { skipInitialIfPresent = false } = {}) {
  const cache = resolve(".cache/downloads");
  await mkdir(cache, { recursive: true });
  await mkdir(directory, { recursive: true });
  const compilerDir = await mkdtemp(join(directory, ".bun-compiler-"));
  let fsWatcher;
  let timer;
  let closed = false;
  let queue = Promise.resolve();
  try {
    const compiler = await stageBunCompiler(target, cache, compilerDir);
    const existing = join(directory, bundleLayout(target).helper("kipivo-agent"));
    if (!skipInitialIfPresent || !(await validArtifact(existing, { executable: true }))) {
      await buildAgent(directory, target, { cache, compiler });
    }
    const scheduleRebuild = () => {
      if (closed) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        queue = queue.then(async () => {
          if (closed) return;
          try {
            await buildAgent(directory, target, { cache, compiler });
          } catch {
            console.error("Worker build failed. Waiting for a fix.");
          }
        });
      }, 150);
    };
    fsWatcher = watch(agentSourceDir, { recursive: true }, (_event, filename) => {
      if (!filename || filename.endsWith(".test.ts")) return;
      scheduleRebuild();
    });
    return {
      async close() {
        closed = true;
        clearTimeout(timer);
        fsWatcher?.close();
        await queue;
        await rm(compilerDir, { recursive: true, force: true });
      },
    };
  } catch (error) {
    fsWatcher?.close();
    await rm(compilerDir, { recursive: true, force: true });
    throw error;
  }
}

export async function runDesktopDev({ testing = false } = {}) {
  const target = resolveDesktopTarget();
  const testDir = testing ? await mkdtemp(resolve(".cache/hmr-")) : undefined;
  const ui = testDir ? join(testDir, "web") : resolve(".");
  if (testDir) {
    await mkdir(ui, { recursive: true });
    await cp("index.html", join(ui, "index.html"));
    await cp("src", join(ui, "src"), { recursive: true });
  }
  const nonce = randomBytes(24).toString("base64");
  const watcher = await workerWatch(resolve(".cache/runtime"), target, {
    skipInitialIfPresent: true,
  });
  process.env.NODE_ENV = "development";
  let server;
  try {
    server = await createServer({
      root: ui,
      configFile: false,
      envDir: false,
      html: { cspNonce: nonce },
      plugins: [
        react(),
        {
          name: "local-development-csp",
          transformIndexHtml: {
            order: "pre",
            handler(html) {
              return html
                .replace("script-src 'self'", "script-src 'self' 'nonce-" + nonce + "'")
                .replace("connect-src 'self'", "connect-src 'self' ws://127.0.0.1:*");
            },
          },
        },
      ],
      server: {
        host: "127.0.0.1",
        port: 0,
        // Delayed copy events from the disposable fixture can reload the whole page mid-test.
        watch: testing ? { usePolling: true } : undefined,
        cors: false,
        fs: { allow: [ui, resolve("node_modules"), resolve("../../node_modules")] },
      },
      optimizeDeps: {
        include: [
          "@tanstack/react-hotkeys",
          "react",
          "react-dom/client",
          "mygo-runtime",
          "lucide-react",
          "react-markdown",
          "remark-gfm",
          "@xterm/xterm",
          "@xterm/addon-fit",
        ],
      },
    });
    await server.listen();
    const port = server.httpServer.address().port;
    const flags = [
      "-ldflags",
      "-X main.devPort=" + port + " -X kipivo-mygo/apps/desktop.devPort=" + port,
    ];
    const args = testing
      ? ["test", "-tags=e2e", "-count=1", "-timeout=80s", ...flags, ".", "-run", "^TestHotReload$"]
      : ["run", ...flags, "."];
    const plan = planGo({
      target,
      purpose: testing ? GoPurpose.TEST : GoPurpose.DEV,
      args,
      extraEnv: testDir ? { KIPIVO_TEST_UI: ui } : {},
    });
    const proc = spawnGo(plan);
    const interrupt = () => proc.kill("SIGINT");
    process.once("SIGINT", interrupt);
    process.once("SIGTERM", interrupt);
    try {
      const [code, signal] = await waitForGoProcess(proc);
      process.exitCode = code ?? (signal === "SIGINT" ? 0 : 1);
    } finally {
      process.off("SIGINT", interrupt);
      process.off("SIGTERM", interrupt);
    }
  } finally {
    await server?.close();
    await watcher.close();
    if (testDir) await rm(testDir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  await runDesktopDev({ testing: process.argv.includes("--test") });
}
