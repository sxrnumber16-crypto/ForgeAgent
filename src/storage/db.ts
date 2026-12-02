import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { LIMITS } from "../shared/limits.js";

export type AuditKind = "tool_call" | "approval" | "session";

export interface AuditEventInput {
  sessionId?: string;
  kind: AuditKind;
  tool?: string;
  /** Short, secret-free summary. Never put file contents or keys here. */
  summary: string;
  ok?: boolean;
  detail?: unknown;
}

export interface AuditEvent extends Required<Omit<AuditEventInput, "detail">> {
  id: number;
  ts: string;
  detail: string | null;
}

export interface SessionInfo {
  id: string;
  createdAt: string;
  workspaceRoot: string | null;
  title: string | null;
}

function toAuditEvent(r: unknown): AuditEvent {
  const row = r as Record<string, unknown>;
  return {
    id: Number(row["id"]),
    sessionId: (row["session_id"] as string | null) ?? "",
    ts: String(row["ts"]),
    kind: row["kind"] as AuditKind,
    tool: (row["tool"] as string | null) ?? "",
    summary: String(row["summary"]),
    ok: row["ok"] === null ? false : Number(row["ok"]) === 1,
    detail: (row["detail"] as string | null) ?? null,
  };
}

function toSessionInfo(r: unknown): SessionInfo {
  const row = r as Record<string, unknown>;
  return {
    id: String(row["id"]),
    createdAt: String(row["created_at"]),
    workspaceRoot: (row["workspace_root"] as string | null) ?? null,
    title: (row["title"] as string | null) ?? null,
  };
}

const MIGRATIONS: string[] = [
  `CREATE TABLE IF NOT EXISTS sessions (
     id TEXT PRIMARY KEY,
     created_at TEXT NOT NULL,
     workspace_root TEXT,
     title TEXT
   );
   CREATE TABLE IF NOT EXISTS audit_events (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     session_id TEXT,
     ts TEXT NOT NULL,
     kind TEXT NOT NULL,
     tool TEXT,
     summary TEXT NOT NULL,
     ok INTEGER,
     detail TEXT
   );
   CREATE TABLE IF NOT EXISTS settings (
     key TEXT PRIMARY KEY,
     value TEXT
   );`,
];

/**
 * SQLite persistence via Node's built-in node:sqlite (no native dependency).
 * Stores metadata only — sessions, audit events, settings. File contents,
 * API keys, and command output are never written here.
 */
export class ForgeStore {
  private readonly db: DatabaseSync;
  /** The path this store was opened with (":memory:" for ephemeral stores). */
  readonly path: string;

  constructor(dbPath: string) {
    this.path = dbPath;
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    for (const m of MIGRATIONS) this.db.exec(m);
  }

  createSession(workspaceRoot: string, title?: string): string {
    const id = randomUUID();
    this.db
      .prepare("INSERT INTO sessions (id, created_at, workspace_root, title) VALUES (?, ?, ?, ?)")
      .run(id, new Date().toISOString(), workspaceRoot, title ?? null);
    this.recordAudit({
      sessionId: id,
      kind: "session",
      summary: `Session started for ${workspaceRoot}`,
      ok: true,
    });
    return id;
  }

  recordAudit(ev: AuditEventInput): number {
    let detail: string | null = null;
    if (ev.detail !== undefined) {
      detail = JSON.stringify(ev.detail).slice(0, LIMITS.maxAuditDetailChars);
    }
    const info = this.db
      .prepare(
        "INSERT INTO audit_events (session_id, ts, kind, tool, summary, ok, detail) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        ev.sessionId ?? null,
        new Date().toISOString(),
        ev.kind,
        ev.tool ?? null,
        ev.summary.slice(0, 500),
        ev.ok === undefined ? null : ev.ok ? 1 : 0,
        detail,
      );
    return Number(info.lastInsertRowid);
  }

  listAudit(sessionId?: string): AuditEvent[] {
    const rows = sessionId
      ? this.db
          .prepare("SELECT * FROM audit_events WHERE session_id = ? ORDER BY id ASC")
          .all(sessionId)
      : this.db.prepare("SELECT * FROM audit_events ORDER BY id ASC").all();
    return rows.map(toAuditEvent);
  }

  /** Most recent audit events first, bounded (for activity/history UIs). */
  listAuditRecent(limit: number): AuditEvent[] {
    const lim = Math.max(1, Math.min(Math.floor(limit) || 1, 1000));
    const rows = this.db.prepare("SELECT * FROM audit_events ORDER BY id DESC LIMIT ?").all(lim);
    return rows.map(toAuditEvent);
  }

  /** All recorded sessions, newest first. */
  listSessions(): SessionInfo[] {
    const rows = this.db
      .prepare("SELECT * FROM sessions ORDER BY created_at DESC, rowid DESC")
      .all();
    return rows.map(toSessionInfo);
  }

  getSession(id: string): SessionInfo | null {
    const row = this.db.prepare("SELECT * FROM sessions WHERE id = ?").get(id);
    return row ? toSessionInfo(row) : null;
  }

  /**
   * Deletes ALL stored history (sessions and audit events). Settings are
   * kept — they are configuration, not history. Returns what was removed.
   */
  clearHistory(): { sessions: number; auditEvents: number } {
    const audit = this.db.prepare("DELETE FROM audit_events").run();
    const sessions = this.db.prepare("DELETE FROM sessions").run();
    return { sessions: Number(sessions.changes), auditEvents: Number(audit.changes) };
  }

  setSetting(key: string, value: string): void {
    this.db
      .prepare(
        "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(key, value);
  }

  getSetting(key: string): string | null {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as
      Record<string, unknown> | undefined;
    if (!row) return null;
    const v = row["value"];
    return typeof v === "string" ? v : null;
  }

  close(): void {
    this.db.close();
  }
}
