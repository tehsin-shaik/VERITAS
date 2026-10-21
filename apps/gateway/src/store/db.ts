import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { IncidentReport, IncidentSummary } from "@edr/protocol";
import type { AuditRecord } from "@edr/core";

/** Closed incidents, their audit chains and reports, in SQLite (Node's built-in driver). */
export class IncidentStore {
  private readonly db: DatabaseSync;

  constructor(path = ":memory:") {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS incidents (
        run_id TEXT PRIMARY KEY,
        stored_at TEXT NOT NULL,
        summary TEXT NOT NULL,
        report TEXT
      );
      CREATE TABLE IF NOT EXISTS audit (
        run_id TEXT NOT NULL REFERENCES incidents(run_id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        record TEXT NOT NULL,
        PRIMARY KEY (run_id, seq)
      );
    `);
  }

  save(summary: IncidentSummary, records: readonly AuditRecord[]): void {
    const incident = this.db.prepare(
      "INSERT OR REPLACE INTO incidents (run_id, stored_at, summary) VALUES (?, ?, ?)",
    );
    const audit = this.db.prepare("INSERT INTO audit (run_id, seq, record) VALUES (?, ?, ?)");
    this.db.exec("BEGIN");
    try {
      this.db.prepare("DELETE FROM audit WHERE run_id = ?").run(summary.runId);
      incident.run(summary.runId, new Date().toISOString(), JSON.stringify(summary));
      for (const r of records) audit.run(summary.runId, r.seq, JSON.stringify(r));
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  list(limit = 200): IncidentSummary[] {
    const rows = this.db
      .prepare("SELECT summary FROM incidents ORDER BY rowid DESC LIMIT ?")
      .all(limit) as { summary: string }[];
    return rows.map((r) => JSON.parse(r.summary) as IncidentSummary);
  }

  summary(runId: string): IncidentSummary | null {
    const row = this.db.prepare("SELECT summary FROM incidents WHERE run_id = ?").get(runId) as
      { summary: string } | undefined;
    return row ? (JSON.parse(row.summary) as IncidentSummary) : null;
  }

  records(runId: string): AuditRecord[] {
    const rows = this.db
      .prepare("SELECT record FROM audit WHERE run_id = ? ORDER BY seq")
      .all(runId) as { record: string }[];
    return rows.map((r) => JSON.parse(r.record) as AuditRecord);
  }

  report(runId: string): IncidentReport | null {
    const row = this.db.prepare("SELECT report FROM incidents WHERE run_id = ?").get(runId) as
      { report: string | null } | undefined;
    return row?.report ? (JSON.parse(row.report) as IncidentReport) : null;
  }

  saveReport(runId: string, report: IncidentReport): void {
    this.db
      .prepare("UPDATE incidents SET report = ? WHERE run_id = ?")
      .run(JSON.stringify(report), runId);
  }

  close(): void {
    this.db.close();
  }
}
