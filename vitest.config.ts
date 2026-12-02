import { defineConfig } from "vitest/config";

// The renderer uses the automatic JSX runtime (same as the Vite build);
// esbuild must transform JSX the same way when vitest loads .tsx files.
export default defineConfig({
  esbuild: { jsx: "automatic" },
});
