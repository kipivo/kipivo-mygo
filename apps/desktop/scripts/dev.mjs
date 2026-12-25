import { randomBytes } from "node:crypto";
import { cp, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { build, createServer } from "vite";
import { GoPurpose, planGo, spawnGo, waitForGoProcess } from "./lib/go.mjs";
import { resolveDesktopTarget } from "./lib/target.mjs";

// Only publish complete bundles. A syntax error must never replace the last good worker.
async function workerWatch(directory) {
  const ready = Promise.withResolvers();
  await mkdir(directory, { recursive: true });
  const watcher = await build({
    configFile: "scripts/agent.config.ts",
    build: { watch: {}, write: false, emptyOutDir: false },
    plugins: [
      {
        name: "publish-worker",
        enforce: "post",
        async generateBundle(_opts, bundle) {
          const worker = bundle["agent.mjs"];
          if (!worker || worker.type !== "chunk") throw new Error("Missing agent entry");
          const tmp = join(directory, ".worker-" + process.pid);
          await writeFile(tmp, worker.code, { mode: 0o600 });
          await rename(tmp, join(directory, "agent.mjs"));
        },
      },
    ],
  });
  watcher.on("event", (event) => {
    if (event.code === "END") ready.resolve();
    if (event.code === "ERROR") console.error("Worker build failed. Waiting for a fix.");
  });
  await ready.promise;
  return watcher;
}

export async function runDesktopDev({ testing = false } = {}) {
  const testDir = testing ? await mkdtemp(resolve(".cache/hmr-")) : undefined;
  const ui = testDir ? join(testDir, "web") : resolve(".");
  if (testDir) {
    await mkdir(ui, { recursive: true });
    await cp("index.html", join(ui, "index.html"));
    await cp("src", join(ui, "src"), { recursive: true });
  }
  const nonce = randomBytes(24).toString("base64");
  const watcher = await workerWatch(resolve(".cache/worker"));
  // The worker build sets NODE_ENV=production, which disables React Fast Refresh.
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
      target: resolveDesktopTarget(),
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
