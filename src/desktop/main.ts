import { app, BrowserWindow, dialog, ipcMain, Notification, session } from "electron";
import { writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../shared/config.js";
import { ForgeError, toForgeError } from "../shared/errors.js";
import { ForgeStore } from "../storage/db.js";
import { DesktopCore } from "./handlers.js";
import { NotificationGate } from "./notifications.js";
import { IPC, type IpcResult } from "./shared/ipc-types.js";

/**
 * Electron main process (Milestone 4). Deliberately thin: it owns the app
 * lifecycle, the BrowserWindow, the native folder dialog, and the IPC
 * envelope wrapping. All behaviour lives in DesktopCore (handlers.ts),
 * which is plain TypeScript over the same core the CLI uses.
 *
 * Window security: contextIsolation on, nodeIntegration off, sandbox on,
 * navigation and new windows denied, and a strict CSP on the packaged
 * renderer (skipped only for the electron-vite dev server, which needs
 * HMR allowances).
 *
 * `--forge-smoke`: opens the window hidden, waits for the renderer to
 * finish loading, prints FORGE_SMOKE_OK and exits 0 (20 s timeout exits
 * 1). Used for headless verification; it exercises app start, IPC
 * registration, and renderer load — not visual appearance.
 */

const here = dirname(fileURLToPath(import.meta.url));
const SMOKE = process.argv.includes("--forge-smoke");

let win: BrowserWindow | null = null;
let store: ForgeStore | null = null;
let core: DesktopCore | null = null;

function envelope<T>(fn: () => Promise<T> | T): Promise<IpcResult<T>> {
  return Promise.resolve()
    .then(fn)
    .then((data): IpcResult<T> => ({ ok: true, data }))
    .catch((err: unknown): IpcResult<T> => {
      const fe = toForgeError(err);
      return { ok: false, error: { code: fe.code, message: fe.message } };
    });
}

function registerIpc(c: DesktopCore): void {
  const handle = (channel: string, fn: (payload: unknown) => Promise<unknown> | unknown): void => {
    ipcMain.handle(channel, (_event, payload: unknown) => envelope(() => fn(payload)));
  };

  handle(IPC.workspacePick, async () => {
    const result = await dialog.showOpenDialog({ properties: ["openDirectory"] });
    const picked = result.filePaths[0];
    if (result.canceled || picked === undefined) return null;
    return c.openWorkspace({ path: picked });
  });
  handle(IPC.workspaceOpen, (p) => c.openWorkspace(p));
  handle(IPC.workspaceOpenPath, (p) => c.openWorkspacePath(p));
  handle(IPC.workspaceRecents, () => c.listRecents());
  handle(IPC.workspaceInfo, () => c.workspaceInfo());
  handle(IPC.filesList, (p) => c.listFiles(p));
  handle(IPC.filesRead, (p) => c.readFile(p));
  handle(IPC.gitStatus, () => c.gitStatus());
  handle(IPC.gitDiff, (p) => c.gitDiff(p));
  handle(IPC.agentRun, (p) => c.runAgent(p));
  handle(IPC.agentCancel, (p) => c.cancelAgent(p));
  handle(IPC.approvalRespond, (p) => c.respondApproval(p));
  handle(IPC.providerTest, () => c.testProvider());
  handle(IPC.providerListModels, () => c.listModels());
  handle(IPC.providerScanProfile, (p) => c.scanProfile(p));
  handle(IPC.providerListPresets, () => c.listPresets());
  handle(IPC.providerSetProfileApiKey, (p) => c.setProfileApiKey(p));
  handle(IPC.skillsList, () => c.listSkills());
  handle(IPC.appInfo, () => c.appInfo());
  handle(IPC.settingsGet, () => c.getSettings());
  handle(IPC.settingsSet, (p) => c.setSettings(p));
  handle(IPC.providerSetSessionApiKey, (p) => c.setSessionApiKey(p));
  handle(IPC.sessionsList, () => c.listSessions());
  handle(IPC.sessionsGet, (p) => c.getSession(p));
  handle(IPC.historyClear, () => c.clearHistory());
  handle(IPC.auditList, (p) => c.listAudit(p));
  handle(IPC.checkpointCreate, () => c.createCheckpoint());
  handle(IPC.filesListAll, () => c.listAllFiles());
  handle(IPC.agentCompact, () => c.compactNow());
  handle(IPC.questionRespond, (p) => c.respondQuestion(p));
  handle(IPC.sessionsResume, (p) => c.resumeSession(p));
  handle(IPC.agentSetMode, (p) => c.setMode(p));
  handle(IPC.commandsList, () => c.listCommands());
  handle(IPC.mcpStatus, () => c.mcpStatus());
  handle(IPC.mcpRestart, (p) => c.restartMcpServer(p));
  handle(IPC.sessionsNew, () => c.newSession());
  handle(IPC.checkpointUndoState, () => c.undoState());
  handle(IPC.checkpointUndo, () => c.undoLastTurn());
  handle(IPC.workspaceWorktree, (p) => c.createWorktree(p));
  handle(IPC.workspaceOpenInVsCode, () => c.openInVsCode());
  handle(IPC.sessionsExport, (p) => c.exportSession(p));
  // The save dialog lives here (like the folder picker): the core
  // renders the export content, the user picks where it goes, and the
  // file is written to exactly that path — nowhere else.
  handle(IPC.exportSave, async (p) => {
    const rec = (p ?? {}) as { defaultName?: unknown; content?: unknown };
    if (
      typeof rec.defaultName !== "string" ||
      rec.defaultName.length === 0 ||
      typeof rec.content !== "string"
    ) {
      throw new ForgeError("INVALID_INPUT", "export:save needs a file name and text content.");
    }
    const result = await dialog.showSaveDialog({
      defaultPath: basename(rec.defaultName),
      filters: [
        { name: "Markdown", extensions: ["md"] },
        { name: "JSON", extensions: ["json"] },
      ],
    });
    if (result.canceled || !result.filePath) return { saved: false };
    await writeFile(result.filePath, rec.content, "utf8");
    return { saved: true, path: result.filePath };
  });
}

function installCsp(): void {
  // The dev server (electron-vite dev) serves the renderer over http with
  // HMR; the strict policy below applies to the packaged file:// build.
  if (process.env["ELECTRON_RENDERER_URL"]) return;
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
            "img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'",
        ],
      },
    });
  });
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1320,
    height: 860,
    show: !SMOKE,
    title: "ForgeAgent",
    webPreferences: {
      preload: join(here, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // No navigation away from the app, no new windows, no external links.
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event, url) => {
    const devUrl = process.env["ELECTRON_RENDERER_URL"];
    if (!devUrl || !url.startsWith(devUrl)) event.preventDefault();
  });

  core?.setEmitter((channel, payload) => {
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  });
  win.on("closed", () => {
    win = null;
    core?.onWindowClosed();
  });

  const devUrl = process.env["ELECTRON_RENDERER_URL"];
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(join(here, "../renderer/index.html"));
  }

  if (SMOKE) {
    win.webContents.once("did-finish-load", () => {
      console.log("FORGE_SMOKE_OK");
      app.exit(0);
    });
    setTimeout(() => {
      console.error("FORGE_SMOKE_TIMEOUT: renderer did not finish loading within 20 s");
      app.exit(1);
    }, 20_000);
  }
}

app
  .whenReady()
  .then(() => {
    const config = loadConfig();
    store = new ForgeStore(config.dbPath);
    // Bundled skills (v1.2): electron-builder copies the repo's skills/
    // folder into the packaged app via extraResources; in dev the same
    // folder sits at the app path root.
    const skillsDir = app.isPackaged
      ? join(process.resourcesPath, "skills")
      : join(app.getAppPath(), "skills");
    // System notifications (v1.6): shown only when the toggle is on
    // (the core checks it before calling) AND the window is unfocused
    // (the gate checks that here); clicking one focuses the window.
    const gate = new NotificationGate({
      isEnabled: () => true, // the core already applied the user's toggle
      isFocused: () => (win ? win.isFocused() : false),
      show: (req, onClick) => {
        if (!Notification.isSupported()) return;
        const n = new Notification({ title: req.title, body: req.body });
        n.on("click", onClick);
        n.show();
      },
      focusWindow: () => {
        if (!win || win.isDestroyed()) return;
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
      },
    });
    core = new DesktopCore({
      store,
      baseConfig: config,
      appInfo: { version: app.getVersion(), platform: process.platform },
      skillsDir,
      notify: (req) => {
        gate.notify(req);
      },
    });
    registerIpc(core);
    installCsp();
    createWindow();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  })
  .catch((err: unknown) => {
    console.error(`ForgeAgent failed to start: ${toForgeError(err).message}`);
    app.exit(1);
  });

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => {
  core?.shutdown();
  core = null;
  try {
    store?.close();
  } catch {
    // Already closed — shutdown stays idempotent.
  }
  store = null;
});
