import { useEffect, useState } from "react";
import type { IpcConnectionReport, IpcResult, SettingsView } from "../shared/ipc-types";

/**
 * Settings: model/provider configuration and the safety rules.
 *
 * The API key field is special: its value is sent to the main process,
 * kept in memory for this session only, and never persisted or echoed
 * back — the panel only ever learns whether a key is set.
 *
 * The safety section is READ-ONLY on purpose: it states the rules the
 * core actually enforces. There are no toggles that pretend to change
 * behaviour they do not change.
 */
export function SettingsPanel({
  settings,
  onSave,
  onSetApiKey,
  onTest,
}: {
  settings: SettingsView;
  onSave: (patch: {
    "provider.baseUrl"?: string;
    "provider.model"?: string;
  }) => Promise<string | null>;
  onSetApiKey: (apiKey: string | null) => Promise<string | null>;
  onTest: () => Promise<IpcResult<IpcConnectionReport>>;
}) {
  const [baseUrl, setBaseUrl] = useState(settings.baseUrl);
  const [model, setModel] = useState(settings.model);
  const [apiKey, setApiKey] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<IpcConnectionReport | null>(null);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    setBaseUrl(settings.baseUrl);
    setModel(settings.model);
  }, [settings.baseUrl, settings.model]);

  const flash = (err: string | null, okText: string) => {
    setError(err);
    setMessage(err ? null : okText);
  };

  return (
    <div>
      <h2 className="section-title">Model settings</h2>
      <p className="small muted">
        Endpoint type:{" "}
        <span className={settings.isLocal ? "badge ok" : "badge warn"}>
          {settings.isLocal ? "LOCAL" : "REMOTE"}
        </span>{" "}
        {settings.isLocal
          ? "Workspace content stays on this machine / LAN."
          : "Workspace content read by tools will be sent to this remote endpoint."}
      </p>

      <label htmlFor="provider-base-url">Provider endpoint (base URL)</label>
      <input
        id="provider-base-url"
        value={baseUrl}
        onChange={(e) => setBaseUrl(e.target.value)}
        placeholder="http://127.0.0.1:1234/v1"
      />
      <label htmlFor="provider-model">Model</label>
      <input
        id="provider-model"
        value={model}
        onChange={(e) => setModel(e.target.value)}
        placeholder="Model id reported by the endpoint"
      />
      <div className="row" style={{ marginTop: 8 }}>
        <button
          type="button"
          className="primary"
          onClick={() => {
            void onSave({ "provider.baseUrl": baseUrl, "provider.model": model }).then((err) =>
              flash(err, "Model settings saved."),
            );
          }}
        >
          Save model settings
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
        <div className="small" aria-label="Connection test result" style={{ marginTop: 8 }}>
          <div>
            Result:{" "}
            {report.ok ? (
              <span className="ok-text">connected</span>
            ) : (
              <span className="error-text">not connected</span>
            )}{" "}
            · {report.isLocal ? "LOCAL" : "REMOTE"} · {report.latencyMs} ms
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

      <h2 className="section-title">Safety settings (enforced by the core)</h2>
      <ul className="small" style={{ paddingLeft: 18, lineHeight: 1.7 }}>
        <li>
          Every terminal command requires your explicit approval — no allowlist, no auto-approve.
        </li>
        <li>
          Every file edit is shown as a diff and applied only after your approval; stale edits are
          refused.
        </li>
        <li>File access is confined to the open workspace; paths escaping it are rejected.</li>
        <li>
          Secret files (.env, *.key, *.pem, id_rsa*, credentials*) are never listed, read, searched,
          checkpointed, or sent to the model.
        </li>
        <li>
          Generated folders (.git, node_modules, build, dist, …) are excluded from browsing and
          tools.
        </li>
        <li>
          Commands run without a shell, with secret-named environment variables stripped, a timeout,
          and output caps.
        </li>
        <li>
          There is no silent cloud fallback: the provider is exactly the endpoint configured above.
        </li>
      </ul>
      <p className="small muted">
        These rules live in the agent core, not in this UI, so they apply identically to the CLI.
        They are shown read-only because a settings toggle that does not change core behaviour would
        be dishonest.
      </p>
    </div>
  );
}
