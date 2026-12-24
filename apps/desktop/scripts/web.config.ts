import { defineConfig } from "vite";

export default defineConfig({
  root: ".",
  envDir: false,
  base: "./",
  build: {
    target: "safari17",
    outDir: "embed/app",
    emptyOutDir: true,
    rolldownOptions: {
      onLog(level, log, handler) {
        // This app only builds client code. Libraries like lucide-react and TanStack mark modules for RSC consumers.
        if (log.code === "MODULE_LEVEL_DIRECTIVE" && log.message.includes("use client")) return;
        handler(level, log);
      },
    },
  },
});
