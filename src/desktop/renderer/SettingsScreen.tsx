import { useEffect, useState } from "react";
import {
  mergeScannedModels,
  type AppInfo,
  type IpcConnectionReport,
  type IpcResult,
  type IpcSkillInfo,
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
} from "./icons";

export type SettingsPageName =
  "general" | "appearance" | "providers" | "models" | "skills" | "shortcuts" | "safety";

const PAGES: Array<{ key: SettingsPageName; label: string; Icon: typeof IconGear }> = [
  { key: "general", label: "General", Icon: IconGear },
  { key: "appearance", label: "Appearance", Icon: IconPalette },
  { key: "providers", label: "Providers", Icon: IconServer },
  { key: "models", label: "Models", Icon: IconCpu },
  { key: "skills", label: "Skills", Icon: IconBook },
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
 * The API key field is session-only and never persisted.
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
  onListSkills,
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
  onScanProfile: (baseUrl: string) => Promise<IpcResult<ScanProfileData>>;
  onListSkills: () => Promise<IpcResult<IpcSkillInfo[]>>;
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
          <GeneralPage settings={settings} appInfo={appInfo} onClearHistory={onClearHistory} />
        ) : null}
        {page === "appearance" ? <AppearancePage settings={settings} onSave={onSave} /> : null}
        {page === "providers" ? (
          <ProvidersPage
            settings={settings}
            onSave={onSave}
            onSetApiKey={onSetApiKey}
            onTest={onTest}
            onScanProfile={onScanProfile}
          />
        ) : null}
        {page === "models" ? <ModelsPage settings={settings} onSave={onSave} /> : null}
        {page === "skills" ? <SkillsPage onSave={onSave} onListSkills={onListSkills} /> : null}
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
}: {
  settings: SettingsView;
  appInfo: AppInfo | null;
  onClearHistory: () => Promise<string>;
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
              Sessions, audit events, and settings live in this local SQLite file. File contents and
              API keys are never stored in it.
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
}: {
  settings: SettingsView;
  onSave: (patch: SettingsPatch) => Promise<string | null>;
  onSetApiKey: (apiKey: string | null) => Promise<string | null>;
  onTest: () => Promise<IpcResult<IpcConnectionReport>>;
  onScanProfile: (baseUrl: string) => Promise<IpcResult<ScanProfileData>>;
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
  const profiles = settings.profiles ?? [];

  useEffect(() => {
    setBaseUrl(settings.baseUrl);
  }, [settings.baseUrl]);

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
  };

  /** Scans an endpoint and builds the profile fields from the result.
   * A failed scan is NOT fatal: the profile saves with no models and a
   * null scannedAt, and the caller surfaces the error plus Rescan. */
  const scanForProfile = async (
    url: string,
  ): Promise<{
    models: ProviderProfile["models"];
    scannedAt: string | null;
    error: string | null;
  }> => {
    const res = await onScanProfile(url);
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
      flash("A profile needs a name and an endpoint. Its models are scanned automatically.", "");
      return;
    }
    if (editingId) {
      const next = profiles.map((p) => (p.id === editingId ? { ...p, name, baseUrl: url } : p));
      void saveProfiles(next).then((err) => {
        if (!err) resetProfileForm();
        flash(err, "Profile saved. Use Rescan on it if the endpoint changed.");
      });
      return;
    }
    setScanning("add");
    void (async () => {
      const scan = await scanForProfile(url);
      const profile: ProviderProfile = {
        id: newProfileId(),
        name,
        baseUrl: url,
        models: scan.models,
        scannedAt: scan.scannedAt,
      };
      const err = await saveProfiles([...profiles, profile]);
      setScanning(null);
      if (err) {
        flash(err, "");
        return;
      }
      resetProfileForm();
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
      const res = await onScanProfile(p.baseUrl);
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
        desc="The endpoint the agent talks to, saved profiles with their scanned models, and the session API key. Adding a provider scans its models automatically — there is no model name to type."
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
          No saved profiles yet. Add one to switch between endpoints (for example LM Studio and
          Ollama) with one click — its models are scanned when you add it.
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
        <h4>{editingId ? "Edit profile" : "Add profile"}</h4>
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
            {editingId ? "Save changes" : scanning === "add" ? "Scanning…" : "Add profile"}
          </button>
          {editingId ? (
            <button type="button" onClick={resetProfileForm}>
              Cancel
            </button>
          ) : null}
        </div>
      </div>

      <h3 className="section-title">API key</h3>
      <label htmlFor="provider-api-key">API key (session only — never saved)</label>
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
            ? "API key set from the environment (FORGEAGENT_API_KEY)."
            : "No API key set. Local endpoints usually need none."}{" "}
        The key is held in the main process's memory only; it is never written to disk, the
        database, logs, or audit events, and it is gone when the app exits.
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
