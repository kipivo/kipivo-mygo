import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import mdx from "fumadocs-mdx/vite";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";
import router from "./tsr.config.json" with { type: "json" };

export default defineConfig(({ command }) => ({
  cacheDir: command === "build" ? "node_modules/.vite-build" : "node_modules/.vite",
  plugins: [
    mdx(),
    tailwindcss(),
    tanstackStart({ router }),
    command === "build" && nitro({ preset: "bun" }),
    react(),
  ],
  server: {
    host: "127.0.0.1",
    port: Number(process.env.DOCS_PORT ?? 3200),
    strictPort: true,
  },
  resolve: {
    alias: {
      "@docs": resolve(import.meta.dirname, "src"),
    },
  },
}));
