import { useEffect, useState } from "react";
import {
  mergeScannedModels,
  type AppInfo,
  type IpcConnectionReport,
  type IpcMcpServer,
  type IpcMcpServerStatus,
  type IpcProviderPreset,
  type IpcResult,
  type IpcSkillInfo,
  type IpcSlashCommand,
  type ProviderProfile,
  type ScanProfileData,
  type SettingsPatch,
  type SettingsView,
  type ThemeName,
} from "../shared/ipc-types";
import {
  IconArrowLeft,
  IconBook,
  IconCpu,
  IconGear,
  IconKeyboard,
  IconPalette,
  IconServer,
  IconShieldCheck,
  IconSliders,
  IconTerminal,
} from "./icons";

export type SettingsPageName =
  | "general"
  | "appearance"
  | "providers"
  | "models"
  | "skills"
  | "mcp"
  | "commands"
  | "shortcuts"
  | "safety";

const PAGES: Array<{ key: SettingsPageName; label: string; Icon: typeof IconGear }> = [
  { key: "general", label: "General", Icon: IconGear },
  { key: "appearance", label: "Appearance", Icon: IconPalette },
  { key: "providers", label: "Providers", Icon: IconServer },
  { key: "models", label: "Models", Icon: IconCpu },
  { key: "skills", label: "Skills", Icon: IconBook },
  { key: "mcp", label: "MCP", Icon: IconSliders },
  { key: "commands", label: "Commands", Icon: IconTerminal },
  { key: "shortcuts", label: "Shortcuts", Icon: IconKeyboard },
  { key: "safety", label: "Safety", Icon: IconShieldCheck },
];

/** Display-only loopback/private classification for profile chips. The
 * core's own classification governs behaviour; this mirrors it so a
 * profile row can be labelled before it is ever activated. */
function isLocalUrl(raw: string): boolean {
  let host: string;
  try {
    host = new URL(raw).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (host === "localhost" || host === "::1" || host === "[::1]") return true;
  if (host.startsWith("127.") || host.startsWith("10.") || host.startsWith("192.168.")) return true;
  const m = /^172\.(\d{1,3})\./.exec(host);
  return m ? Number(m[1]) >= 16 && Number(m[1]) <= 31 : false;
}

let profileSeq = 0;
function newProfileId(): string {
  profileSeq += 1;
  return `p-${Date.now().toString(36)}-${profileSeq}`;
}

function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <input
      type="checkbox"
      role="switch"
      className="switch"
      checked={checked}
      aria-label={label}
      onChange={(e) => onChange(e.target.checked)}
    />
  );
}

/**
 * Full-screen Settings: General / Appearance / Providers / Models /
 * Skills / Shortcuts / Safety. Every control here is wired to a real
 * core path — persisted settings, the provider connection test, live
 * endpoint scans. Since v1.2, adding a provider scans its models
 * automatically (no hand-typed model names), models are enabled or
 * disabled per profile, and the Safety page carries the one real
 * policy toggle (Strict mode) alongside the enforced-by-core facts.
 * Since v1.7 the Providers page starts from the built-in provider
 * catalog (base URLs baked in — only an API key to type), and a
 * profile's key is saved in the local database and reused until
 * replaced or removed; the separate session key stays memory-only.
 */
export function SettingsScreen({
  settings,
  appInfo,
  page,
  onPage,
  onBack,
  onSave,
  onSetApiKey,
  onTest,
  onScanProfile,
  onListPresets,
  onSetProfileApiKey,
  onListSkills,
  onListCommands,
  onMcpStatus,
  onRestartMcpServer,
  onClearHistory,
}: {
  settings: SettingsView;
  appInfo: AppInfo | null;
  page: SettingsPageName;
  onPage: (page: SettingsPageName) => void;
  onBack: () => void;
  onSave: (patch: SettingsPatch) => Promise<string | null>;
  onSetApiKey: (apiKey: string | null) => Promise<string | null>;
  onTest: () => Promise<IpcResult<IpcConnectionReport>>;
  onScanProfile: (
    baseUrl: string,
    opts?: { apiKey?: string; profileId?: string },
  ) => Promise<IpcResult<ScanProfileData>>;
  onListPresets: () => Promise<IpcResult<IpcProviderPreset[]>>;
  onSetProfileApiKey: (profileId: string, apiKey: string | null) => Promise<string | null>;
  onListSkills: () => Promise<IpcResult<IpcSkillInfo[]>>;
  onListCommands: () => Promise<IpcResult<IpcSlashCommand[]>>;
  onMcpStatus: () => Promise<IpcResult<IpcMcpServerStatus[]>>;
  onRestartMcpServer: (name: string) => Promise<IpcResult<IpcMcpServerStatus>>;
  onClearHistory: () => Promise<string>;
}) {
  return (
    <div className="settings-view">
      <nav className="settings-nav" aria-label="Settings pages">
        <button type="button" className="back-btn" onClick={onBack}>
          <IconArrowLeft size={15} />
          Back to app
        </button>
        {PAGES.map(({ key, label, Icon }) => (
          <button
            key={key}
            type="button"
            className="settings-nav-item"
            aria-current={page === key ? "page" : undefined}
            onClick={() => onPage(key)}
          >
            <Icon size={15} />
            {label}
          </button>
        ))}
      </nav>
      <div className="settings-content">
        {page === "general" ? (
          <GeneralPage
            settings={settings}
            appInfo={appInfo}
            onClearHistory={onClearHistory}
            onSave={onSave}
          />
        ) : null}
        {page === "appearance" ? <AppearancePage settings={settings} onSave={onSave} /> : null}
        {page === "providers" ? (
          <ProvidersPage
            settings={settings}
            onSave={onSave}
            onSetApiKey={onSetApiKey}
            onTest={onTest}
            onScanProfile={onScanProfile}
            onListPresets={onListPresets}
            onSetProfileApiKey={onSetProfileApiKey}
          />
        ) : null}
        {page === "models" ? <ModelsPage settings={settings} onSave={onSave} /> : null}
        {page === "skills" ? <SkillsPage onSave={onSave} onListSkills={onListSkills} /> : null}
        {page === "mcp" ? (
          <McpPage
            settings={settings}
            onSave={onSave}
            onMcpStatus={onMcpStatus}
            onRestartMcpServer={onRestartMcpServer}
          />
        ) : null}
        {page === "commands" ? <CommandsPage onListCommands={onListCommands} /> : null}
        {page === "shortcuts" ? <ShortcutsPage /> : null}
        {page === "safety" ? <SafetyPage settings={settings} onSave={onSave} /> : null}
      </div>
    </div>
  );
}

function PageHead({ title, desc }: { title: string; desc: string }) {
  return (
    <>
      <h2 className="settings-heading">{title}</h2>
      <p className="muted settings-desc">{desc}</p>
    </>
  );
}

function GeneralPage({
  settings,
  appInfo,
  onClearHistory,
  onSave,
}: {
  settings: SettingsView;
  appInfo: AppInfo | null;
  onClearHistory: () => Promise<string>;
  onSave: (patch: SettingsPatch) => Promise<string | null>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  return (
    <div>
      <PageHead title="General" desc="App information and stored data." />
      <div className="settings-card">
        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-title">Version</div>
            <div className="setting-desc">The ForgeAgent build running on this machine.</div>
          </div>
          <div className="setting-control mono">{appInfo ? appInfo.version : "…"}</div>
        </div>
        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-title">Data file</div>
            <div className="setting-desc">
              Sessions, audit events, and settings live in this local SQLite file. File contents are
              never stored in it; a provider API key is stored only when you save one on a profile
              (Providers page), so that profile keeps working until you replace or remove it.
            </div>
          </div>
          <div className="setting-control mono small break-all">
            {appInfo ? appInfo.dbPath : "…"}
          </div>
        </div>
        {appInfo?.skillsDir ? (
          <div className="setting-row">
            <div className="setting-text">
              <div className="setting-title">Skills folder</div>
              <div className="setting-desc">
                The bundled skills the agent can load are read from this folder. Manage them under
                Skills.
              </div>
            </div>
            <div className="setting-control mono small break-all">{appInfo.skillsDir}</div>
          </div>
        ) : null}
        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-title">Platform</div>
            <div className="setting-desc">Operating system the app is running on.</div>
          </div>
          <div className="setting-control">{appInfo ? appInfo.platform : "…"}</div>
        </div>
        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-title">API key</div>
            <div className="setting-desc">
              {settings.sessionApiKeySet
                ? "A key was entered on the Providers page for this session."
                : settings.apiKeySet
                  ? "A key is in effect from the environment (FORGEAGENT_API_KEY)."
                  : "No API key is set. Local endpoints usually need none."}{" "}
              Keys are kept in memory only — manage it under Providers.
            </div>
          </div>
          <div className="setting-control">
            <span className="badge">{settings.apiKeySet ? "Set" : "Not set"}</span>
          </div>
        </div>
        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-title">Notifications</div>
            <div className="setting-desc">
              Show a system notification when a run finishes, or when an approval or question is
              waiting, while the ForgeAgent window is not focused. Clicking the notification brings
              the window to the front. Nothing is notified while you are looking at the app.
            </div>
          </div>
          <div className="setting-control">
            <Switch
              checked={settings.notificationsEnabled ?? true}
              onChange={(next) => {
                void onSave({ "ui.notifications": next ? "true" : "false" }).then((err) => {
                  setMessage(
                    err
                      ? `Could not save: ${err}`
                      : next
                        ? "Notifications on — you will be notified about finished runs and waiting approvals while the window is unfocused."
                        : "Notifications off — no system notifications will be shown.",
                  );
                });
              }}
              label="Desktop notifications"
            />
          </div>
        </div>
        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-title">Format files after edits</div>
            <div className="setting-desc">
              When the open workspace has Prettier (a config file or the prettier dependency),
              ForgeAgent runs it on each file right after an edit is applied. A formatter failure
              never blocks the run — it is noted in Activity. Turn off to skip formatting entirely.
            </div>
          </div>
          <div className="setting-control">
            <Switch
              checked={settings.formattersAuto}
              onChange={(next) => {
                void onSave({ "formatters.auto": next ? "true" : "false" }).then((err) => {
                  setMessage(
                    err
                      ? `Could not save: ${err}`
                      : next
                        ? "Formatter on — edited files will be formatted with Prettier when available."
                        : "Formatter off — edited files are left exactly as the agent wrote them.",
                  );
                });
              }}
              label="Format files after edits with Prettier"
            />
          </div>
        </div>
        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-title">History</div>
            <div className="setting-desc">
              Delete all stored sessions and audit events. Settings and profiles are kept.
            </div>
          </div>
          <div className="setting-control">
            {confirming ? (
              <span className="row">
                <button
                  type="button"
                  className="danger"
                  onClick={() => {
                    setConfirming(false);
                    void onClearHistory().then(setMessage);
                  }}
                >
                  Confirm clear
                </button>
                <button type="button" onClick={() => setConfirming(false)}>
                  Cancel
                </button>
              </span>
            ) : (
              <button type="button" onClick={() => setConfirming(true)}>
                Clear history
              </button>
            )}
          </div>
        </div>
      </div>
      {message ? (
        <p className="ok-text small" role="status">
          {message}
        </p>
      ) : null}
    </div>
  );
}

function AppearancePage({
  settings,
  onSave,
}: {
  settings: SettingsView;
  onSave: (patch: SettingsPatch) => Promise<string | null>;
}) {
  const [error, setError] = useState<string | null>(null);
  const options: Array<{ value: ThemeName; label: string; desc: string }> = [
    { value: "dark", label: "Dark", desc: "Near-black interface, day or night." },
    { value: "light", label: "Light", desc: "Bright interface for lit rooms." },
    { value: "system", label: "System", desc: "Follow the operating system's appearance." },
  ];
  return (
    <div>
      <PageHead title="Appearance" desc="Choose how ForgeAgent looks." />
      <div className="settings-card">
        {options.map((opt) => (
          <div key={opt.value} className="setting-row">
            <div className="setting-text">
              <div className="setting-title">{opt.label}</div>
              <div className="setting-desc">{opt.desc}</div>
            </div>
            <div className="setting-control">
              <button
                type="button"
                aria-pressed={settings.theme === opt.value}
                className={settings.theme === opt.value ? "primary" : ""}
                onClick={() => {
                  void onSave({ "ui.theme": opt.value }).then(setError);
                }}
              >
                {settings.theme === opt.value ? "Selected" : "Select"}
              </button>
            </div>
          </div>
        ))}
      </div>
      {error ? (
        <p className="error-text small" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function ProvidersPage({
  settings,
  onSave,
  onSetApiKey,
  onTest,
  onScanProfile,
  onListPresets,
  onSetProfileApiKey,
}: {
  settings: SettingsView;
  onSave: (patch: SettingsPatch) => Promise<string | null>;
  onSetApiKey: (apiKey: string | null) => Promise<string | null>;
  onTest: () => Promise<IpcResult<IpcConnectionReport>>;
  onScanProfile: (
    baseUrl: string,
    opts?: { apiKey?: string; profileId?: string },
  ) => Promise<IpcResult<ScanProfileData>>;
  onListPresets: () => Promise<IpcResult<IpcProviderPreset[]>>;
  onSetProfileApiKey: (profileId: string, apiKey: string | null) => Promise<string | null>;
}) {
  const [baseUrl, setBaseUrl] = useState(settings.baseUrl);
  const [apiKey, setApiKey] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<IpcConnectionReport | null>(null);
  const [testing, setTesting] = useState(false);
  const [scanning, setScanning] = useState<string | null>(null);

  // Profile form state; editingId === null means "add" mode.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pName, setPName] = useState("");
  const [pBaseUrl, setPBaseUrl] = useState("");
  const [pContextWindow, setPContextWindow] = useState("32768");
  // v1.7: the catalog preset the form was filled from (null = Custom),
  // the key typed into the form, and the preset picker filter.
  const [presets, setPresets] = useState<IpcProviderPreset[]>([]);
  const [pPresetId, setPPresetId] = useState<string | null>(null);
  const [pApiKey, setPApiKey] = useState("");
  const [presetFilter, setPresetFilter] = useState("");
  const profiles = settings.profiles ?? [];

  useEffect(() => {
    setBaseUrl(settings.baseUrl);
  }, [settings.baseUrl]);

  useEffect(() => {
    let live = true;
    void onListPresets().then((res) => {
      if (live && res.ok) setPresets(res.data);
    });
    return () => {
      live = false;
    };
  }, [onListPresets]);

  const flash = (err: string | null, okText: string) => {
    setError(err);
    setMessage(err ? null : okText);
  };

  const saveProfiles = async (
    next: ProviderProfile[],
    activeId?: string,
  ): Promise<string | null> => {
    const patch: SettingsPatch = { "provider.profiles": JSON.stringify(next) };
    if (activeId !== undefined) patch["provider.activeProfileId"] = activeId;
    return onSave(patch);
  };

  const resetProfileForm = () => {
    setEditingId(null);
    setPName("");
    setPBaseUrl("");
    setPContextWindow("32768");
    setPPresetId(null);
    setPApiKey("");
    setPresetFilter("");
  };

  /** Fills the add form from a catalog preset: name + base URL are
   * baked in; the only thing left to type is the API key. */
  const choosePreset = (preset: IpcProviderPreset) => {
    setPPresetId(preset.id);
    setPName(preset.name);
    setPBaseUrl(preset.baseUrl);
    setPApiKey("");
  };

  const chooseCustom = () => {
    setPPresetId(null);
    setPName("");
    setPBaseUrl("");
    setPApiKey("");
  };

  const formPreset = presets.find((p) => p.id === pPresetId) ?? null;
  const editingProfile = profiles.find((p) => p.id === editingId) ?? null;
  // The key field shows for key-requiring presets and for Custom
  // (optional there); local presets never ask for one. In edit mode it
  // is the replace-key field.
  const showKeyField = editingId !== null || formPreset === null || formPreset.requiresKey;
  const keyRequired = editingId === null && formPreset !== null && formPreset.requiresKey;

  /** Scans an endpoint and builds the profile fields from the result.
   * A failed scan is NOT fatal: the profile saves with no models and a
   * null scannedAt, and the caller surfaces the error plus Rescan. */
  const scanForProfile = async (
    url: string,
    key?: string,
  ): Promise<{
    models: ProviderProfile["models"];
    scannedAt: string | null;
    error: string | null;
  }> => {
    const res = await onScanProfile(url, key ? { apiKey: key } : undefined);
    if (!res.ok) return { models: [], scannedAt: null, error: res.error.message };
    return {
      models: res.data.models.map((id) => ({ id, enabled: true })),
      scannedAt: new Date().toISOString(),
      error: null,
    };
  };

  const submitProfile = () => {
    const name = pName.trim();
    const url = pBaseUrl.trim();
    if (!name || !url) {
      flash(
        "A profile needs a name and an endpoint. Pick a provider above, or choose Custom provider and type both.",
        "",
      );
      return;
    }
    const cw = Number(pContextWindow);
    if (!Number.isInteger(cw) || cw < 1024 || cw > 10_000_000) {
      flash("Context window must be a whole number of tokens between 1024 and 10000000.", "");
      return;
    }
    const key = pApiKey.trim();
    if (editingId) {
      const next = profiles.map((p) =>
        p.id === editingId ? { ...p, name, baseUrl: url, contextWindow: cw } : p,
      );
      void (async () => {
        const err = await saveProfiles(next);
        if (err) {
          flash(err, "");
          return;
        }
        // A typed key replaces the saved one; an empty field leaves
        // the saved key untouched (Remove key is the explicit delete).
        const kerr = key ? await onSetProfileApiKey(editingId, key) : null;
        if (kerr) {
          flash(`Profile saved, but the API key was not: ${kerr}`, "");
          return;
        }
        resetProfileForm();
        flash(
          null,
          key
            ? "Profile saved — API key replaced."
            : "Profile saved. Use Rescan on it if the endpoint changed.",
        );
      })();
      return;
    }
    setScanning("add");
    void (async () => {
      const scan = await scanForProfile(url, key || undefined);
      const profile: ProviderProfile = {
        id: newProfileId(),
        name,
        baseUrl: url,
        models: scan.models,
        scannedAt: scan.scannedAt,
        contextWindow: cw,
        ...(pPresetId ? { presetId: pPresetId } : {}),
      };
      const err = await saveProfiles([...profiles, profile]);
      setScanning(null);
      if (err) {
        flash(err, "");
        return;
      }
      // The key is saved against the new profile: entered once, it is
      // reused for this provider's scans and runs from now on.
      const kerr = key ? await onSetProfileApiKey(profile.id, key) : null;
      resetProfileForm();
      if (kerr) {
        flash(`Profile "${name}" was saved, but its API key was not: ${kerr}`, "");
        return;
      }
      if (scan.error) {
        flash(
          `Profile "${name}" was saved, but the model scan failed: ${scan.error} Start the server, then use Rescan on the profile.`,
          "",
        );
      } else {
        flash(null, `Profile "${name}" added — ${scan.models.length} model(s) scanned.`);
      }
    })();
  };

  const rescanProfile = (p: ProviderProfile) => {
    setScanning(p.id);
    void (async () => {
      // The profile's saved key (if any) authenticates the rescan.
      const res = await onScanProfile(p.baseUrl, { profileId: p.id });
      setScanning(null);
      if (!res.ok) {
        flash(`Rescan of "${p.name}" failed: ${res.error.message}`, "");
        return;
      }
      const merged = mergeScannedModels(p.models, res.data.models);
      const next = profiles.map((x) =>
        x.id === p.id ? { ...x, models: merged, scannedAt: new Date().toISOString() } : x,
      );
      const err = await saveProfiles(next);
      flash(err, `Rescanned "${p.name}" — ${merged.length} model(s) now listed.`);
    })();
  };

  const toggleModel = (p: ProviderProfile, modelId: string, enabled: boolean) => {
    const next = profiles.map((x) =>
      x.id === p.id
        ? { ...x, models: x.models.map((m) => (m.id === modelId ? { ...m, enabled } : m)) }
        : x,
    );
    void saveProfiles(next).then((err) => flash(err, "Model list updated."));
  };

  return (
    <div>
      <PageHead
        title="Providers"
        desc="The endpoint the agent talks to, and saved profiles with their scanned models. Add a provider from the built-in catalog — its base URL is filled in, you type only the API key — or add a Custom provider with your own endpoint. Adding scans all of the provider's models automatically."
      />

      <h3 className="section-title">Active endpoint</h3>
      <p className="small muted">
        Endpoint type:{" "}
        <span className={settings.isLocal ? "badge ok" : "badge warn"}>
          {settings.isLocal ? "LOCAL" : "REMOTE"}
        </span>{" "}
        {settings.isLocal
          ? "Workspace content stays on this machine / LAN."
          : "Workspace content read by tools will be sent to this remote endpoint."}
        {settings.activeProfileId
          ? " This endpoint comes from the active profile below."
          : " This endpoint was set directly (no profile is active)."}{" "}
        The active model is{" "}
        <span className="mono">
          {settings.model || "(none — runs will refuse until one is picked)"}
        </span>
        ; pick models under Models or from the composer.
      </p>

      <label htmlFor="provider-base-url">Provider endpoint (base URL)</label>
      <input
        id="provider-base-url"
        value={baseUrl}
        onChange={(e) => setBaseUrl(e.target.value)}
        placeholder="http://127.0.0.1:1234/v1"
      />
      <div className="row" style={{ marginTop: 8 }}>
        <button
          type="button"
          className="primary"
          onClick={() => {
            void onSave({ "provider.baseUrl": baseUrl }).then((err) =>
              flash(err, "Endpoint saved."),
            );
          }}
        >
          Save endpoint
        </button>
        <button
          type="button"
          disabled={testing}
          onClick={() => {
            setTesting(true);
            void onTest()
              .then((res) => {
                if (res.ok) {
                  setReport(res.data);
                  setError(null);
                } else {
                  setReport(null);
                  setError(`Connection test failed: ${res.error.message}`);
                }
              })
              .finally(() => setTesting(false));
          }}
        >
          {testing ? "Testing…" : "Test connection"}
        </button>
      </div>

      {report ? (
        <div
          className="small result-card"
          aria-label="Connection test result"
          style={{ marginTop: 10 }}
        >
          <div>
            Result:{" "}
            {report.ok ? (
              <span className="badge ok">connected</span>
            ) : (
              <span className="badge err">not connected</span>
            )}{" "}
            <span className={report.isLocal ? "chip" : "chip remote"}>
              {report.isLocal ? "LOCAL" : "REMOTE"}
            </span>{" "}
            · {report.latencyMs} ms
          </div>
          <div>
            Endpoint: <span className="mono">{report.baseUrl}</span>
          </div>
          <div>Model: {report.model || "(none configured)"}</div>
          <div>
            Tool calling: {report.toolCalling} (cannot be probed reliably — reported honestly)
          </div>
          {report.models && report.models.length > 0 ? (
            <div>Models reported: {report.models.join(", ")}</div>
          ) : null}
          {report.warnings.map((w, i) => (
            <div key={i} className="muted">
              Warning: {w}
            </div>
          ))}
          {report.error ? <div className="error-text">Error: {report.error}</div> : null}
        </div>
      ) : null}

      <h3 className="section-title">Profiles</h3>
      {profiles.length === 0 ? (
        <p className="small muted">
          No saved profiles yet. Add one from the catalog below to switch between providers with one
          click — its models are scanned when you add it.
        </p>
      ) : (
        profiles.map((p) => {
          const active = settings.activeProfileId === p.id;
          const enabledCount = p.models.filter((m) => m.enabled).length;
          return (
            <div key={p.id}>
              <div className="profile-row">
                <div className="profile-text">
                  <div className="profile-name">
                    {p.name} {active ? <span className="badge ok">Active</span> : null}{" "}
                    <span className={isLocalUrl(p.baseUrl) ? "chip" : "chip remote"}>
                      {isLocalUrl(p.baseUrl) ? "LOCAL" : "REMOTE"}
                    </span>
                  </div>
                  <div className="muted small mono break-all">{p.baseUrl}</div>
                  <div className="muted small">
                    {p.models.length === 0
                      ? "No models scanned yet — runs on this provider will refuse until a scan succeeds."
                      : `${p.models.length} model(s) scanned · ${enabledCount} enabled`}
                    {" · "}
                    {p.scannedAt
                      ? `Scanned ${new Date(p.scannedAt).toLocaleString()}`
                      : "Never scanned (added before automatic scanning, or the scan failed)"}
                    {" · "}Context window: {(p.contextWindow ?? 32768).toLocaleString()} tokens
                    {" · "}
                    {p.hasApiKey ? (
                      <span className="badge ok">API key saved</span>
                    ) : isLocalUrl(p.baseUrl) ? (
                      "No API key (local provider)"
                    ) : (
                      "No API key saved"
                    )}
                  </div>
                </div>
                <div className="row">
                  <button
                    type="button"
                    disabled={scanning === p.id}
                    onClick={() => rescanProfile(p)}
                    aria-label={`Rescan models of profile ${p.name}`}
                  >
                    {scanning === p.id ? "Scanning…" : "Rescan"}
                  </button>
                  <button
                    type="button"
                    disabled={active}
                    onClick={() => {
                      void saveProfiles(profiles, p.id).then((err) =>
                        flash(err, `Profile "${p.name}" is now active.`),
                      );
                    }}
                    aria-label={`Set profile ${p.name} active`}
                  >
                    Set active
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(p.id);
                      setPName(p.name);
                      setPBaseUrl(p.baseUrl);
                      setPContextWindow(String(p.contextWindow ?? 32768));
                      setPPresetId(p.presetId ?? null);
                      setPApiKey("");
                    }}
                    aria-label={`Edit profile ${p.name}`}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="danger-outline"
                    onClick={() => {
                      const next = profiles.filter((x) => x.id !== p.id);
                      void saveProfiles(next, active ? "" : undefined).then((err) =>
                        flash(err, `Profile "${p.name}" deleted.`),
                      );
                      if (editingId === p.id) resetProfileForm();
                    }}
                    aria-label={`Delete profile ${p.name}`}
                  >
                    Delete
                  </button>
                </div>
              </div>
              {p.models.length > 0 ? (
                <div style={{ margin: "0 0 10px 12px" }}>
                  {p.models.map((m) => (
                    <div key={m.id} className="model-row">
                      <div className="profile-text">
                        <span className="mono small">{m.id}</span>
                      </div>
                      <Switch
                        checked={m.enabled}
                        onChange={(next) => toggleModel(p, m.id, next)}
                        label={`Enable model ${m.id} of profile ${p.name}`}
                      />
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })
      )}

      <div className="profile-form">
        <h4>{editingId ? "Edit profile" : "Add provider"}</h4>
        {editingId ? null : (
          <>
            <label htmlFor="preset-search">Provider</label>
            <input
              id="preset-search"
              value={presetFilter}
              onChange={(e) => setPresetFilter(e.target.value)}
              placeholder="Search providers…"
              aria-label="Search providers"
            />
            <div className="preset-list" role="listbox" aria-label="Built-in providers">
              {presets
                .filter(
                  (preset) =>
                    presetFilter.trim() === "" ||
                    preset.name.toLowerCase().includes(presetFilter.trim().toLowerCase()) ||
                    preset.baseUrl.toLowerCase().includes(presetFilter.trim().toLowerCase()),
                )
                .map((preset) => (
                  <button
                    type="button"
                    key={preset.id}
                    role="option"
                    aria-selected={pPresetId === preset.id}
                    aria-label={`Choose provider ${preset.name}`}
                    className={`preset-row${pPresetId === preset.id ? " selected" : ""}`}
                    onClick={() => choosePreset(preset)}
                  >
                    <span className="preset-main">
                      <span className="preset-name">{preset.name}</span>
                      <span className="muted small mono break-all">{preset.baseUrl}</span>
                      {preset.note ? <span className="muted small">{preset.note}</span> : null}
                    </span>
                    <span className={preset.requiresKey ? "chip remote" : "chip"}>
                      {preset.requiresKey ? "API key" : "No key needed"}
                    </span>
                  </button>
                ))}
              <button
                type="button"
                role="option"
                aria-selected={pPresetId === null}
                aria-label="Choose a custom provider"
                className={`preset-row${pPresetId === null ? " selected" : ""}`}
                onClick={chooseCustom}
              >
                <span className="preset-main">
                  <span className="preset-name">Custom provider</span>
                  <span className="muted small">
                    Any other OpenAI-compatible endpoint — you type the base URL and, if it needs
                    one, the API key.
                  </span>
                </span>
                <span className="chip">Base URL + key</span>
              </button>
            </div>
          </>
        )}
        <label htmlFor="profile-name">Profile name</label>
        <input
          id="profile-name"
          value={pName}
          onChange={(e) => setPName(e.target.value)}
          placeholder="LM Studio (local)"
        />
        <label htmlFor="profile-base-url">Profile endpoint (base URL)</label>
        <input
          id="profile-base-url"
          value={pBaseUrl}
          onChange={(e) => setPBaseUrl(e.target.value)}
          placeholder="http://127.0.0.1:1234/v1"
        />
        {formPreset && !formPreset.requiresKey && !editingId ? (
          <p className="small muted" style={{ margin: "6px 0 0" }}>
            This is a local provider — no API key needed. Just make sure the server is running, then
            add it.
          </p>
        ) : null}
        {showKeyField ? (
          <>
            <label htmlFor="profile-api-key">
              {editingId ? "API key" : keyRequired ? "API key" : "API key (optional)"}
            </label>
            <input
              id="profile-api-key"
              type="password"
              value={pApiKey}
              onChange={(e) => setPApiKey(e.target.value)}
              placeholder={
                editingId
                  ? editingProfile?.hasApiKey
                    ? "Key saved — type a new one to replace it"
                    : "No key saved — type one to save it"
                  : "Paste the provider's API key"
              }
              autoComplete="off"
            />
            <p className="small muted" style={{ margin: "4px 0 0" }}>
              {editingId
                ? "Leave empty to keep the saved key. The key is stored in this app's local database and reused for this profile's scans and runs — it is never shown again, logged, or exported."
                : "Saved once in this app's local database and reused for this provider's scans and runs until you replace or remove it — no need to type it again. It is never shown again, logged, or exported."}
            </p>
            {editingId && editingProfile?.hasApiKey ? (
              <div className="row" style={{ marginTop: 6 }}>
                <span className="badge ok">API key saved</span>
                <button
                  type="button"
                  className="danger-outline"
                  onClick={() => {
                    void onSetProfileApiKey(editingId, null).then((err) =>
                      flash(err, "API key removed from this profile."),
                    );
                  }}
                  aria-label={`Remove the saved API key of profile ${editingProfile.name}`}
                >
                  Remove key
                </button>
              </div>
            ) : null}
          </>
        ) : null}
        <label htmlFor="profile-context-window">Context window (tokens)</label>
        <input
          id="profile-context-window"
          type="number"
          min={1024}
          max={10000000}
          step={1024}
          value={pContextWindow}
          onChange={(e) => setPContextWindow(e.target.value)}
        />
        <p className="small muted" style={{ margin: "6px 0 0" }}>
          Used by the composer's context meter and auto-compaction (which summarizes older turns
          past 85%). Default 32768 — set it to the model's real window.
        </p>
        {editingId ? null : (
          <p className="small muted" style={{ margin: "6px 0 0" }}>
            On save, the endpoint is scanned and every model it reports is added (all enabled). If
            the server is down, the profile still saves with no models — rescan it later.
          </p>
        )}
        <div className="row" style={{ marginTop: 8 }}>
          <button
            type="button"
            className="primary"
            disabled={scanning === "add"}
            onClick={submitProfile}
          >
            {editingId ? "Save changes" : scanning === "add" ? "Scanning…" : "Add provider"}
          </button>
          {editingId ? (
            <button type="button" onClick={resetProfileForm}>
              Cancel
            </button>
          ) : null}
        </div>
      </div>

      <h3 className="section-title">Session API key</h3>
      <label htmlFor="provider-api-key">
        API key for the direct endpoint (session only — never saved)
      </label>
      <input
        id="provider-api-key"
        type="password"
        value={apiKey}
        onChange={(e) => setApiKey(e.target.value)}
        placeholder={settings.apiKeySet ? "A key is currently set" : "No key set"}
        autoComplete="off"
      />
      <p className="small muted" style={{ margin: "4px 0" }}>
        Status:{" "}
        {settings.sessionApiKeySet
          ? "API key set for this session (entered here)."
          : settings.apiKeySet
            ? "API key set from the environment (FORGEAGENT_API_KEY), or saved on the active profile."
            : "No API key set. Local endpoints usually need none."}{" "}
        This fallback key is for the endpoint set directly above; it is held in the main process's
        memory only and is gone when the app exits. A key saved on a profile (above) is stored in
        the local database instead, and takes precedence whenever that profile is active.
      </p>
      <div className="row">
        <button
          type="button"
          disabled={apiKey.trim() === ""}
          onClick={() => {
            void onSetApiKey(apiKey).then((err) => {
              setApiKey("");
              flash(err, "API key set for this session.");
            });
          }}
        >
          Set session key
        </button>
        <button
          type="button"
          disabled={!settings.sessionApiKeySet}
          onClick={() => {
            void onSetApiKey(null).then((err) => flash(err, "Session API key cleared."));
          }}
        >
          Clear session key
        </button>
      </div>

      {message ? (
        <p className="ok-text small" role="status">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="error-text small" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function ModelsPage({
  settings,
  onSave,
}: {
  settings: SettingsView;
  onSave: (patch: SettingsPatch) => Promise<string | null>;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const profiles = settings.profiles ?? [];
  const activeProfile = profiles.find((p) => p.id === settings.activeProfileId);

  const saveProfiles = async (next: ProviderProfile[]): Promise<string | null> =>
    onSave({ "provider.profiles": JSON.stringify(next) });

  const toggleModel = (p: ProviderProfile, modelId: string, enabled: boolean) => {
    const next = profiles.map((x) =>
      x.id === p.id
        ? { ...x, models: x.models.map((m) => (m.id === modelId ? { ...m, enabled } : m)) }
        : x,
    );
    void saveProfiles(next).then((err) => {
      setError(err);
      setMessage(err ? null : "Model list updated.");
    });
  };

  const setActiveModel = (p: ProviderProfile, modelId: string) => {
    void onSave({ "provider.activeProfileId": p.id, "provider.model": modelId }).then((err) => {
      setError(err);
      setMessage(err ? null : `Active model set to ${modelId} (${p.name}).`);
    });
  };

  return (
    <div>
      <PageHead
        title="Models"
        desc="Every model found by scanning your providers, grouped by provider. Disabled models never appear in the composer's model picker. Scanning happens on the Providers page (add or Rescan)."
      />
      <div className="settings-card">
        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-title">Current model</div>
            <div className="setting-desc">
              The model the agent will call for the next run
              {activeProfile ? `, from ${activeProfile.name}` : ""}. Changing the model in the
              composer applies from the next message.
            </div>
          </div>
          <div className="setting-control mono">{settings.model || "(no model set)"}</div>
        </div>
      </div>

      {profiles.length === 0 ? (
        <div className="empty">
          No providers yet. Add one under Providers — its models are scanned automatically and will
          appear here.
        </div>
      ) : (
        profiles.map((p) => {
          const isActiveProfile = settings.activeProfileId === p.id;
          return (
            <div key={p.id}>
              <div className="row" style={{ margin: "16px 0 8px" }}>
                <h3 className="section-title" style={{ margin: 0, flex: 1 }}>
                  {p.name}
                  {isActiveProfile ? " · active provider" : ""}
                </h3>
                <span className="muted small mono">{p.baseUrl}</span>
              </div>
              {p.models.length === 0 ? (
                <div className="empty">
                  No models scanned for this provider yet. Rescan it under Providers — if the server
                  is down, the scan fails honestly and this stays empty.
                </div>
              ) : (
                p.models.map((m) => {
                  const isCurrent = isActiveProfile && settings.model === m.id;
                  return (
                    <div key={m.id} className="model-row">
                      <div className="profile-text">
                        <span className="mono small">{m.id}</span>
                        {isCurrent ? (
                          <>
                            {" "}
                            <span className="badge ok">Active</span>
                          </>
                        ) : null}
                      </div>
                      {m.enabled && !isCurrent ? (
                        <button
                          type="button"
                          onClick={() => setActiveModel(p, m.id)}
                          aria-label={`Set ${m.id} as the active model`}
                        >
                          Set as active
                        </button>
                      ) : null}
                      <Switch
                        checked={m.enabled}
                        onChange={(next) => toggleModel(p, m.id, next)}
                        label={`Enable model ${m.id} of provider ${p.name}`}
                      />
                    </div>
                  );
                })
              )}
            </div>
          );
        })
      )}
      {message ? (
        <p className="ok-text small" role="status">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="error-text small" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function SkillsPage({
  onSave,
  onListSkills,
}: {
  onSave: (patch: SettingsPatch) => Promise<string | null>;
  onListSkills: () => Promise<IpcResult<IpcSkillInfo[]>>;
}) {
  const [skills, setSkills] = useState<IpcSkillInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = () => {
    void onListSkills().then((res) => {
      if (res.ok) {
        setSkills(res.data);
        setError(null);
      } else {
        setError(res.error.message);
      }
    });
  };

  useEffect(load, []);

  const toggle = (skill: IpcSkillInfo, enabled: boolean) => {
    if (!skills) return;
    const next = skills.map((s) => (s.name === skill.name ? { ...s, enabled } : s));
    setSkills(next);
    const disabled = next.filter((s) => !s.enabled).map((s) => s.name);
    void onSave({ "skills.disabled": JSON.stringify(disabled) }).then((err) => {
      setError(err);
      setMessage(
        err
          ? null
          : enabled
            ? `Skill "${skill.name}" enabled — the model can load it again.`
            : `Skill "${skill.name}" disabled — it no longer appears in the model's skill list.`,
      );
      if (err) load();
    });
  };

  return (
    <div>
      <PageHead
        title="Skills"
        desc="Bundled playbooks for app and web development that ship with ForgeAgent. The agent sees the enabled skills' names and descriptions and can load one's full instructions when a task matches. Disabled skills are hidden from the model entirely."
      />
      {error ? (
        <p className="error-text small" role="alert">
          {error}
        </p>
      ) : null}
      {skills === null ? (
        <div className="empty">Loading skills…</div>
      ) : skills.length === 0 ? (
        <div className="empty">No bundled skills were found in the skills folder.</div>
      ) : (
        skills.map((s) => (
          <div key={s.name} className="profile-row" style={{ alignItems: "flex-start" }}>
            <div className="profile-text">
              <div className="profile-name mono">{s.name}</div>
              <div className="muted small">{s.description}</div>
              <details>
                <summary className="small">Preview instructions</summary>
                <pre className="skill-body">{s.body}</pre>
              </details>
            </div>
            <Switch
              checked={s.enabled}
              onChange={(next) => toggle(s, next)}
              label={`Enable skill ${s.name}`}
            />
          </div>
        ))
      )}
      {message ? (
        <p className="ok-text small" role="status">
          {message}
        </p>
      ) : null}
    </div>
  );
}

interface McpDraft {
  name: string;
  transport: "stdio" | "http";
  command: string;
  argsText: string;
  envText: string;
  url: string;
  trusted: boolean;
}

function mcpToDraft(s: IpcMcpServer): McpDraft {
  return {
    name: s.name,
    transport: s.transport,
    command: s.command ?? "",
    argsText: (s.args ?? []).join("\n"),
    envText: Object.entries(s.env ?? {})
      .map(([k, v]) => `${k}=${v}`)
      .join("\n"),
    url: s.url ?? "",
    trusted: s.trusted,
  };
}

function mcpFromDraft(d: McpDraft): IpcMcpServer {
  const args = d.argsText
    .split("\n")
    .map((a) => a.trim())
    .filter((a) => a !== "");
  const env: Record<string, string> = {};
  for (const line of d.envText.split("\n")) {
    const eq = line.indexOf("=");
    if (eq > 0) env[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
  }
  return {
    name: d.name.trim(),
    transport: d.transport,
    trusted: d.trusted,
    ...(d.transport === "stdio"
      ? {
          command: d.command.trim(),
          ...(args.length > 0 ? { args } : {}),
          ...(Object.keys(env).length > 0 ? { env } : {}),
        }
      : { url: d.url.trim() }),
  };
}

function McpPage({
  settings,
  onSave,
  onMcpStatus,
  onRestartMcpServer,
}: {
  settings: SettingsView;
  onSave: (patch: SettingsPatch) => Promise<string | null>;
  onMcpStatus: () => Promise<IpcResult<IpcMcpServerStatus[]>>;
  onRestartMcpServer: (name: string) => Promise<IpcResult<IpcMcpServerStatus>>;
}) {
  const [drafts, setDrafts] = useState<McpDraft[]>(() => settings.mcpServers.map(mcpToDraft));
  const [statuses, setStatuses] = useState<IpcMcpServerStatus[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const loadStatus = () => {
    void onMcpStatus().then((res) => {
      if (res.ok) setStatuses(res.data);
    });
  };
  useEffect(loadStatus, []);

  const savedJson = JSON.stringify(settings.mcpServers);
  useEffect(() => {
    setDrafts(settings.mcpServers.map(mcpToDraft));
    loadStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedJson]);

  const statusFor = (name: string) => statuses?.find((s) => s.name === name);

  const saveAll = () => {
    const servers = drafts.map(mcpFromDraft);
    void onSave({ "mcp.servers": JSON.stringify(servers) }).then((err) => {
      setError(err);
      setMessage(err ? null : "MCP servers saved. They start lazily on the next agent run.");
    });
  };

  const update = (i: number, patch: Partial<McpDraft>) => {
    setDrafts((prev) => prev.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  };

  return (
    <div>
      <PageHead
        title="MCP servers"
        desc="Model Context Protocol servers extend the agent with their own tools, offered to the model as mcp__<server>__<tool>. Servers start lazily on first use and are killed when the app exits or the workspace closes. Tool calls are their own approval category: they ask first, unless the server is marked Trusted below (Strict mode still asks). Environment values are stored only in your local settings database and are never written to the audit trail or logs."
      />
      {drafts.length === 0 ? (
        <div className="empty">
          No MCP servers configured. Add one below — for example a filesystem or database server you
          run locally.
        </div>
      ) : (
        drafts.map((d, i) => {
          const st = statusFor(d.name);
          return (
            <div key={i} className="settings-card" style={{ marginBottom: 12 }}>
              <div className="setting-row">
                <div className="setting-text">
                  <div className="setting-title">Name</div>
                  <div className="setting-desc">
                    Becomes part of every tool name: mcp__{d.name || "…"}__&lt;tool&gt;.
                  </div>
                </div>
                <div className="setting-control">
                  <input
                    type="text"
                    className="mono"
                    aria-label={`MCP server ${i + 1} name`}
                    value={d.name}
                    onChange={(e) => update(i, { name: e.target.value })}
                  />
                </div>
              </div>
              <div className="setting-row">
                <div className="setting-text">
                  <div className="setting-title">Transport</div>
                  <div className="setting-desc">
                    stdio spawns a local process; HTTP connects to a streamable-HTTP endpoint.
                  </div>
                </div>
                <div className="setting-control">
                  <select
                    aria-label={`MCP server ${d.name} transport`}
                    value={d.transport}
                    onChange={(e) =>
                      update(i, { transport: e.target.value === "http" ? "http" : "stdio" })
                    }
                  >
                    <option value="stdio">stdio (local process)</option>
                    <option value="http">Streamable HTTP</option>
                  </select>
                </div>
              </div>
              {d.transport === "stdio" ? (
                <>
                  <div className="setting-row">
                    <div className="setting-text">
                      <div className="setting-title">Command</div>
                      <div className="setting-desc">Executable to spawn (no shell is used).</div>
                    </div>
                    <div className="setting-control">
                      <input
                        type="text"
                        className="mono"
                        aria-label={`MCP server ${d.name} command`}
                        value={d.command}
                        onChange={(e) => update(i, { command: e.target.value })}
                      />
                    </div>
                  </div>
                  <div className="setting-row">
                    <div className="setting-text">
                      <div className="setting-title">Arguments</div>
                      <div className="setting-desc">One argument per line.</div>
                    </div>
                    <div className="setting-control">
                      <textarea
                        className="mono"
                        rows={2}
                        aria-label={`MCP server ${d.name} arguments`}
                        value={d.argsText}
                        onChange={(e) => update(i, { argsText: e.target.value })}
                      />
                    </div>
                  </div>
                  <div className="setting-row">
                    <div className="setting-text">
                      <div className="setting-title">Environment</div>
                      <div className="setting-desc">
                        One KEY=VALUE per line, passed to the server process. Stored only in your
                        local settings database — never audited or logged.
                      </div>
                    </div>
                    <div className="setting-control">
                      <textarea
                        className="mono"
                        rows={2}
                        aria-label={`MCP server ${d.name} environment`}
                        value={d.envText}
                        onChange={(e) => update(i, { envText: e.target.value })}
                      />
                    </div>
                  </div>
                </>
              ) : (
                <div className="setting-row">
                  <div className="setting-text">
                    <div className="setting-title">URL</div>
                    <div className="setting-desc">The streamable-HTTP MCP endpoint.</div>
                  </div>
                  <div className="setting-control">
                    <input
                      type="text"
                      className="mono"
                      aria-label={`MCP server ${d.name} URL`}
                      value={d.url}
                      onChange={(e) => update(i, { url: e.target.value })}
                    />
                  </div>
                </div>
              )}
              <div className="setting-row">
                <div className="setting-text">
                  <div className="setting-title">Trusted</div>
                  <div className="setting-desc">
                    Trusted servers' tool calls run without asking. Leave off unless you fully trust
                    what this server does — its tools can act with your user's permissions.
                  </div>
                </div>
                <div className="setting-control">
                  <Switch
                    checked={d.trusted}
                    onChange={(next) => update(i, { trusted: next })}
                    label={`Trust MCP server ${d.name}`}
                  />
                </div>
              </div>
              <div className="setting-row">
                <div className="setting-text">
                  <div className="setting-title">Status</div>
                  <div className="setting-desc">
                    {st
                      ? st.state === "ready"
                        ? `Running — tools: ${st.tools.map((t) => t.name).join(", ") || "none reported"}`
                        : st.state === "failed"
                          ? `Failed: ${st.error ?? "unknown error"}`
                          : st.state === "starting"
                            ? "Starting…"
                            : "Not started (starts lazily on first use)."
                      : "Not started (starts lazily on first use)."}
                  </div>
                </div>
                <div className="setting-control row">
                  <span
                    className={`badge ${st?.state === "ready" ? "ok" : st?.state === "failed" ? "err" : ""}`}
                  >
                    {st?.state ?? "stopped"}
                  </span>
                  {st?.state === "failed" ? (
                    <button
                      type="button"
                      onClick={() => {
                        void onRestartMcpServer(d.name).then((res) => {
                          if (res.ok) {
                            setStatuses((prev) =>
                              (prev ?? []).map((s) => (s.name === res.data.name ? res.data : s)),
                            );
                            setMessage(
                              res.data.state === "ready"
                                ? `MCP server "${d.name}" restarted — tools: ${res.data.tools.map((t) => t.name).join(", ") || "none"}.`
                                : `MCP server "${d.name}" still failing: ${res.data.error ?? "unknown error"}`,
                            );
                          } else {
                            setError(res.error.message);
                          }
                        });
                      }}
                    >
                      Restart
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="danger"
                    onClick={() => setDrafts((prev) => prev.filter((_, j) => j !== i))}
                  >
                    Remove
                  </button>
                </div>
              </div>
            </div>
          );
        })
      )}
      <div className="row" style={{ gap: 8 }}>
        <button
          type="button"
          onClick={() =>
            setDrafts((prev) => [
              ...prev,
              {
                name: "",
                transport: "stdio",
                command: "",
                argsText: "",
                envText: "",
                url: "",
                trusted: false,
              },
            ])
          }
        >
          Add server
        </button>
        <button type="button" className="primary" onClick={saveAll}>
          Save servers
        </button>
        <button type="button" onClick={loadStatus}>
          Refresh status
        </button>
      </div>
      {message ? (
        <p className="ok-text small" role="status">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="error-text small" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function CommandsPage({
  onListCommands,
}: {
  onListCommands: () => Promise<IpcResult<IpcSlashCommand[]>>;
}) {
  const [commands, setCommands] = useState<IpcSlashCommand[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void onListCommands().then((res) => {
      if (res.ok) setCommands(res.data);
      else setError(res.error.message);
    });
  }, [onListCommands]);
  return (
    <div>
      <PageHead
        title="Slash commands"
        desc="Type / in the composer to run one of these. Custom commands are Markdown prompt templates in <workspace>/.forgeagent/commands/*.md and ~/.forgeagent/commands/*.md — the file name is the command name, frontmatter carries the description, and $ARGUMENTS in the body is replaced by what you type after the command. This list is read-only; edit the files themselves to change a command."
      />
      {error ? (
        <p className="error-text small" role="alert">
          {error}
        </p>
      ) : null}
      {commands === null ? (
        <div className="empty">Loading commands…</div>
      ) : (
        commands.map((c) => (
          <div
            key={`${c.source}:${c.name}`}
            className="profile-row"
            style={{ alignItems: "flex-start" }}
          >
            <div className="profile-text">
              <div className="profile-name mono">/{c.name}</div>
              <div className="muted small">{c.description || "(no description)"}</div>
            </div>
            <span className="badge">{c.source}</span>
          </div>
        ))
      )}
    </div>
  );
}

function ShortcutsPage() {
  const rows: Array<{ action: string; keys: string }> = [
    { action: "Send the task", keys: "Enter" },
    { action: "New line in the task box", keys: "Shift + Enter" },
    { action: "Stop the running task", keys: "Esc" },
    { action: "Open a project folder", keys: "Ctrl / ⌘ + O" },
    { action: "Open settings", keys: "Ctrl / ⌘ + ,  or  Ctrl / ⌘ + 4" },
    { action: "Activity panel (workspace view)", keys: "Ctrl / ⌘ + 1" },
    { action: "Review panel (workspace view)", keys: "Ctrl / ⌘ + 2" },
    { action: "History panel (workspace view)", keys: "Ctrl / ⌘ + 3" },
  ];
  return (
    <div>
      <PageHead
        title="Shortcuts"
        desc="The keyboard shortcuts that work in this version. They are fixed — this list is informational, not a remapping screen."
      />
      <div className="settings-card">
        {rows.map((r) => (
          <div key={r.action} className="setting-row">
            <div className="setting-text">
              <div className="setting-title">{r.action}</div>
            </div>
            <div className="setting-control">
              <kbd>{r.keys}</kbd>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function SafetyPage({
  settings,
  onSave,
}: {
  settings: SettingsView;
  onSave: (patch: SettingsPatch) => Promise<string | null>;
}) {
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  return (
    <div>
      <PageHead
        title="Safety"
        desc="How the approval policy works since v1.2. The rules are enforced by the agent core — identically for the desktop app and the CLI — and every decision, automatic or asked, is written to the audit trail."
      />
      <div className="settings-card" style={{ marginBottom: 14 }}>
        <div className="setting-row">
          <div className="setting-text">
            <div className="setting-title">Strict mode</div>
            <div className="setting-desc">
              Ask before every file edit and every terminal command — the behaviour of versions
              before v1.2. Off (the default) means the smart policy below applies.
            </div>
          </div>
          <div className="setting-control">
            <Switch
              checked={settings.strictApprovals}
              onChange={(next) => {
                void onSave({ "safety.strictApprovals": next ? "true" : "false" }).then((err) => {
                  setError(err);
                  setMessage(
                    err
                      ? null
                      : next
                        ? "Strict mode on — every edit and command will ask first."
                        : "Strict mode off — the smart approval policy applies.",
                  );
                });
              }}
              label="Strict mode: ask before every edit and command"
            />
          </div>
        </div>
      </div>
      {message ? (
        <p className="ok-text small" role="status">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="error-text small" role="alert">
          {error}
        </p>
      ) : null}
      <ul className="small safety-list">
        <li>
          <IconShieldCheck size={15} />
          <span>
            Inside the open workspace, normal work needs no approval: file edits apply directly (the
            diff is still produced first and shown in Review, and the decision is audited), and
            ordinary commands — build, test, lint, typecheck, format, git status/diff/add/ commit,
            local file operations, dev servers — run immediately.
          </span>
        </li>
        <li>
          <IconShieldCheck size={15} />
          <span>
            The agent asks first before: installing or adding packages (including global installs),
            publishing or deploying (git push, package publish, deploy tools), privilege escalation
            (sudo, runas), running downloaded code (curl | sh, Invoke-Expression on remote content),
            commands that reference paths outside the workspace, and destructive commands aimed
            outside the workspace.
          </span>
        </li>
        <li>
          <IconShieldCheck size={15} />
          <span>
            Any file access outside the open workspace asks with the exact path and whether it is a
            read or a write; approving covers that single access only.
          </span>
        </li>
        <li>
          <IconShieldCheck size={15} />
          <span>
            Network access is its own approval category (since v1.4): the web tools — web_fetch and
            web_search — ask before every use, like installs and publishing, because they send data
            off this machine. Fetched pages are capped at 512 KB and 15 seconds and reduced to
            readable text before the model sees them. In Plan mode the agent is read-only: edit,
            command, and checkpoint tools are refused outright, and only inspection, diagnostics,
            and the (still approval-gated) web tools remain.
          </span>
        </li>
        <li>
          <IconShieldCheck size={15} />
          <span>
            MCP tool calls are their own approval category (since v1.5): calls to a server you
            configured ask first, with the server, tool, and arguments shown — unless you marked
            that server Trusted on the MCP page. Strict mode asks for every MCP call. MCP servers
            run as child processes of the app with secret-named environment variables stripped (plus
            the env you configured for that server, which is never written to the audit trail or
            logs), and they are killed when the app exits or the workspace closes. Subagent (task
            tool) runs follow this same policy in their own child sessions.
          </span>
        </li>
        <li>
          <IconShieldCheck size={15} />
          <span>
            Secret files (.env, *.key, *.pem, id_rsa*, credentials*) are refused outright everywhere
            — never listed, read, searched, checkpointed, or sent to the model — and no approval can
            override that refusal.
          </span>
        </li>
        <li>
          <IconShieldCheck size={15} />
          <span>
            Generated folders (.git, node_modules, build, dist, …) are excluded from browsing and
            tools.
          </span>
        </li>
        <li>
          <IconShieldCheck size={15} />
          <span>
            Commands run without a shell, with secret-named environment variables stripped, a
            timeout, and output caps. Checkpoints still ask before they are created.
          </span>
        </li>
        <li>
          <IconShieldCheck size={15} />
          <span>
            There is no silent cloud fallback: the provider is exactly the endpoint configured under
            Providers.
          </span>
        </li>
      </ul>
    </div>
  );
}
