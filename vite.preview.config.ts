import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * Dev-only preview build: bundles preview/preview.html + the mock bridge
 * + the REAL renderer into out/preview so the desktop UI can be opened in
 * a plain browser (no Electron) for visual QA / screenshots. Separate
 * from electron.vite.config.ts; the packaged app never includes this.
 */
export default defineConfig({
  root: "preview",
  plugins: [react()],
  build: {
    outDir: resolve(__dirname, "out/preview"),
    emptyOutDir: true,
    rollupOptions: {
      input: { index: resolve(__dirname, "preview/preview.html") },
    },
  },
});
