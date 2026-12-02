import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";

/**
 * electron-vite build for the Milestone 4 desktop app. Three targets:
 *  - main:    src/desktop/main.ts    → out/main/index.js (ESM; the package
 *             is "type": "module" and Electron ≥ 28 loads ESM mains)
 *  - preload: src/desktop/preload.ts → out/preload/index.cjs (CommonJS —
 *             required for sandboxed preload scripts)
 *  - renderer: src/desktop/renderer  → out/renderer (React, bundled)
 * Dependencies of the main process (zod, diff) stay external and resolve
 * from node_modules at runtime (electron-vite's default externalizeDeps).
 */
export default defineConfig({
  main: {
    build: {
      outDir: "out/main",
      rolldownOptions: {
        input: { index: resolve(__dirname, "src/desktop/main.ts") },
      },
    },
  },
  preload: {
    build: {
      outDir: "out/preload",
      rolldownOptions: {
        input: { index: resolve(__dirname, "src/desktop/preload.ts") },
        output: { format: "cjs", entryFileNames: "[name].cjs" },
      },
    },
  },
  renderer: {
    root: "src/desktop/renderer",
    plugins: [react()],
    build: {
      outDir: resolve(__dirname, "out/renderer"),
      rollupOptions: {
        input: { index: resolve(__dirname, "src/desktop/renderer/index.html") },
      },
    },
  },
});
