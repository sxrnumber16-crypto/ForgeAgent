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

  constructor(dbPath: string) {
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
    return rows.map((r) => {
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
    });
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
