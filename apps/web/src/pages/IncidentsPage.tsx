import { useState } from "react";
import type { IncidentReport } from "@edr/protocol";
import { SourceBadge } from "../components/Advice.js";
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
  const [report, setReport] = useState<IncidentReport | null>(null);
  const [reportBusy, setReportBusy] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const closed = incidents.some((i) => i.runId === selected);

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
    setReport(null);
    setReportError(null);
    setRecords(await api.auditRecords<AuditRecordView[]>(runId).catch(() => []));
  };
  const loadReport = async () => {
    if (!selected) return;
    setReportBusy(true);
    setReportError(null);
    try {
      setReport(await api.report(selected));
    } catch (e) {
      setReportError((e as Error).message);
    } finally {
      setReportBusy(false);
    }
  };
  const saveReport = () => {
    if (!report) return;
    const f = report.facts;
    const md = [
      `# Incident report ${f.incidentId} (${f.runId})`,
      "",
      `${f.title}: ${f.outcome} at T+${f.closedAtS} s. Audit head \`${f.auditHead}\`.`,
      "",
      `## Narrative (${report.narrative.source === "LIVE" ? `AI, ${report.narrative.model}` : "rule-based"})`,
      "",
      report.narrative.narrative,
      ...(report.narrative.lessons.length
        ? ["", "## Lessons", "", ...report.narrative.lessons.map((l) => `- ${l}`)]
        : []),
      "",
      "## Timeline (from the audit log)",
      "",
      ...f.timeline.map((e) => `- T+${e.t} s: ${e.text}`),
      "",
      "## Security warnings",
      "",
      ...(f.security.length ? f.security.map((e) => `- T+${e.t} s: ${e.text}`) : ["- none"]),
      "",
    ].join("\n");
    const url = URL.createObjectURL(new Blob([md], { type: "text/markdown" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${f.runId}-report.md`;
    a.click();
    URL.revokeObjectURL(url);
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
      <Card title="Incidents" hint="Closed runs are kept in the gateway database" className="wide">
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
                    <button className="link" onClick={() => void api.download(r.runId, "json")}>
                      JSON
                    </button>{" "}
                    ·{" "}
                    <button className="link" onClick={() => void api.download(r.runId, "csv")}>
                      CSV
                    </button>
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
        title="Post-incident report"
        hint="Facts from the audit log; narrative from the advisor (labelled)"
        className="wide"
        right={
          report ? (
            <button className="ghost" onClick={saveReport}>
              Download .md
            </button>
          ) : (
            closed && (
              <button className="ghost" disabled={reportBusy} onClick={loadReport}>
                {reportBusy ? "Writing…" : "Generate report"}
              </button>
            )
          )
        }
      >
        {reportError && <p className="error">{reportError}</p>}
        {report ? (
          <div className="report">
            <p>
              <SourceBadge meta={report.narrative} />{" "}
              <span className="muted small">
                {report.facts.events} events · commands {report.facts.commands.accepted} accepted /{" "}
                {report.facts.commands.rejected} rejected · security warnings{" "}
                {report.facts.security.length}
              </span>
            </p>
            <p>{report.narrative.narrative}</p>
            {report.narrative.lessons.length > 0 && (
              <ul className="advice-why">
                {report.narrative.lessons.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <Empty>
            {closed
              ? "Generate a report for the selected incident."
              : "Select a closed incident to write its report."}
          </Empty>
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
