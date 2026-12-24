import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  envDir: false,
  ssr: { noExternal: true },
  build: {
    outDir: ".cache/worker",
    ssr: fileURLToPath(import.meta.resolve("@kipivo/agent/worker")),
    target: "node24",
    minify: true,
    rolldownOptions: { output: { entryFileNames: "agent.mjs", codeSplitting: false } },
  },
});
