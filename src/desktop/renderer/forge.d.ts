import type { ForgeApi } from "../shared/ipc-types";

/**
 * The preload bridge surface. The renderer has no Node/Electron access —
 * `window.forge` (exposed by the preload via contextBridge) is all it gets.
 */
declare global {
  interface Window {
    forge: ForgeApi;
  }
}

export {};
