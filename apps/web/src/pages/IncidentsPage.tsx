import { useState } from "react";
import type { MissionStore } from "../state/store.js";
import { Card, Badge, Empty } from "../components/ui.js";
import { api } from "../lib/api.js";
import { fmtT } from "../lib/mission.js";
import { verifyChain, type AuditRecordView } from "../lib/verify.js";

export function IncidentsPage(props: { store: MissionStore }) {
  const { snapshot: s, incidents } = props.store;
  const [selected, setSelected] = useState<string | null>(null);
  const [records, setRecords] = useState<AuditRecordView[]>([]);
  const [check, setCheck] = useState<string | null>(null);

  const rows = [
    ...(s && !s.terminal
      ? [
          {
            runId: s.runId,
            title: s.title,
            incidentId: s.incident.id,
            outcome: "IN PROGRESS",
            responseTimeS: null,
            auditHead: s.auditHead,
          },
        ]
      : []),
    ...incidents,
  ];

  const open = async (runId: string) => {
    setSelected(runId);
    setCheck(null);
    const res = await fetch(api.exportUrl(runId, "json"));
    setRecords(res.ok ? ((await res.json()) as AuditRecordView[]) : []);
  };
  const reverify = async () => {
    const r = await verifyChain(records);
    setCheck(
      r.ok
        ? `Chain intact: ${records.length} records recomputed in this browser`
        : `Chain broken at record ${r.brokenAt}`,
    );
  };

  return (
    <div className="page-grid">
      <Card title="Incidents" hint="Runs since the gateway started" className="wide">
        {rows.length ? (
          <table className="table">
            <thead>
              <tr>
                <th>Run</th>
                <th>Incident</th>
                <th>Scenario</th>
                <th>Outcome</th>
                <th>Response</th>
                <th>Audit head</th>
                <th>Export</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.runId}
                  className={selected === r.runId ? "selected" : ""}
                  onClick={() => open(r.runId)}
                >
                  <td>
                    <strong>{r.runId}</strong>
                  </td>
                  <td>{r.incidentId}</td>
                  <td>{r.title}</td>
                  <td>
                    <Badge
                      tone={
                        r.outcome === "RESOLVED" ? "ok" : r.outcome === "ABORTED" ? "crit" : "info"
                      }
                    >
                      {r.outcome}
                    </Badge>
                  </td>
                  <td>{r.responseTimeS === null ? "—" : `${r.responseTimeS} s`}</td>
                  <td className="mono">{r.auditHead.slice(0, 12)}…</td>
                  <td onClick={(e) => e.stopPropagation()}>
                    <a href={api.exportUrl(r.runId, "json")}>JSON</a> ·{" "}
                    <a href={api.exportUrl(r.runId, "csv")}>CSV</a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty>No incidents yet.</Empty>
        )}
      </Card>

      <Card
        title="Audit timeline"
        hint={
          selected ? `${selected} · ${records.length} hash-chained records` : "Select an incident"
        }
        className="wide"
        right={
          records.length > 0 && (
            <button className="ghost" onClick={reverify}>
              Re-verify chain
            </button>
          )
        }
      >
        {check && <p className={check.startsWith("Chain intact") ? "ok" : "crit"}>{check}</p>}
        {records.length ? (
          <ol className="audit">
            {records
              .filter((r) => r.event.kind !== "SENSOR")
              .map((r) => (
                <li key={r.seq}>
                  <span className="tl-time">{fmtT(r.event.t)}</span>
                  <span className="tl-text">{r.event.text}</span>
                  <span className="mono muted">{r.hash.slice(0, 10)}</span>
                </li>
              ))}
          </ol>
        ) : (
          <Empty>Pick a run above to load its audit trail.</Empty>
        )}
      </Card>
    </div>
  );
}
