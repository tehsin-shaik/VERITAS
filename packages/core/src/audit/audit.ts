import { createHash } from "node:crypto";
import type { MissionEvent } from "@edr/protocol";
import { canonicalJson } from "../commands/canonical.js";

export const GENESIS_HASH = "0".repeat(64);

export interface AuditRecord {
  seq: number;
  prevHash: string;
  hash: string;
  event: MissionEvent;
}

export const auditHash = (prevHash: string, event: MissionEvent): string =>
  createHash("sha256")
    .update(`${prevHash}\n${canonicalJson(event)}`)
    .digest("hex");

/** Append-only, hash-chained log: editing, removing or reordering any record breaks the chain. */
export class AuditLog {
  readonly records: AuditRecord[] = [];

  get head(): string {
    return this.records.at(-1)?.hash ?? GENESIS_HASH;
  }

  append(event: MissionEvent): AuditRecord {
    const prevHash = this.head;
    const record = { seq: this.records.length, prevHash, hash: auditHash(prevHash, event), event };
    this.records.push(record);
    return record;
  }
}

export type ChainCheck =
  { ok: true; head: string } | { ok: false; brokenAt: number; reason: string };

export function verifyAuditChain(records: readonly AuditRecord[]): ChainCheck {
  let prev = GENESIS_HASH;
  for (const [i, r] of records.entries()) {
    if (r.seq !== i)
      return { ok: false, brokenAt: i, reason: `sequence ${r.seq} at position ${i}` };
    if (r.prevHash !== prev) return { ok: false, brokenAt: i, reason: "previous-hash link broken" };
    if (auditHash(prev, r.event) !== r.hash) {
      return { ok: false, brokenAt: i, reason: "record contents do not match hash" };
    }
    prev = r.hash;
  }
  return { ok: true, head: prev };
}

export const auditToJson = (records: readonly AuditRecord[]): string =>
  `${JSON.stringify(records, null, 2)}\n`;

const CSV_COLUMNS = ["seq", "t", "kind", "severity", "type", "text", "prevHash", "hash"] as const;

function csvField(v: string | number): string {
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

export function auditToCsv(records: readonly AuditRecord[]): string {
  const rows = records.map((r) =>
    [
      r.seq,
      r.event.t,
      r.event.kind,
      r.event.severity,
      r.event.type,
      r.event.text,
      r.prevHash,
      r.hash,
    ]
      .map(csvField)
      .join(","),
  );
  return `${[CSV_COLUMNS.join(","), ...rows].join("\n")}\n`;
}
