import { useEffect, useState, type ReactNode } from "react";
import type { IncidentSummary } from "@edr/protocol";
import type { MissionStore } from "../state/store.js";
import { Badge, Card, Empty } from "../components/ui.js";
import { summarize } from "../lib/analytics.js";
import { DEMO, demo } from "../lib/demo.js";

const fmt = (x: number | null | undefined, unit = "", digits = 0) =>
  x === null || x === undefined ? "—" : `${x.toFixed(digits)}${unit}`;

function Kpi(props: { label: string; value: ReactNode; sub: string; tone?: string }) {
  return (
    <div className="kpi">
      <div className="stat-label">{props.label}</div>
      <div className={`kpi-value ${props.tone ?? ""}`}>{props.value}</div>
      <div className="kpi-sub">{props.sub}</div>
    </div>
  );
}

function BarChart(props: {
  bars: { key: string; label: string; value: number; hl: boolean }[];
  unit: string;
  tone: "info" | "crit";
}) {
  const W = 520;
  const H = 190;
  const L = 34;
  const B = 22;
  const top = Math.max(2, Math.ceil(Math.max(0, ...props.bars.map((b) => b.value)) / 2) * 2);
  const y = (v: number) => H - B - (v / top) * (H - B - 10);
  const slot = (W - L) / Math.max(1, props.bars.length);
  const w = Math.min(70, slot * 0.6);
  return (
    <svg
      className={`chart ${props.tone}`}
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={`Chart (${props.unit})`}
    >
      {[0, top / 2, top].map((t) => (
        <g key={t}>
          <line className="grid" x1={L} x2={W} y1={y(t)} y2={y(t)} />
          <text className="tick" x={L - 6} y={y(t) + 4} textAnchor="end">
            {t}
          </text>
        </g>
      ))}
      {props.bars.map((b, i) => {
        const x = L + slot * i + (slot - w) / 2;
        return (
          <g key={b.key}>
            <rect
              className={`bar-fill ${b.hl ? "hl" : ""}`}
              x={x}
              y={y(b.value)}
              width={w}
              height={H - B - y(b.value)}
              rx="4"
            >
              <title>{`${b.key}: ${b.value} ${props.unit}`}</title>
            </rect>
            <text className="tick" x={x + w / 2} y={H - 6} textAnchor="middle">
              {b.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function AnalyticsPage(props: { store: MissionStore }) {
  const session = props.store.incidents;
  const [recorded, setRecorded] = useState<IncidentSummary[]>([]);
  useEffect(() => {
    if (DEMO) demo.recorded().then(setRecorded, () => setRecorded([]));
  }, []);
  const mine = new Set(session.map((r) => r.runId));
  const runs = [...session, ...recorded.filter((r) => !mine.has(r.runId)).reverse()];
  const a = summarize(runs);
  const fleet = props.store.snapshot?.drones ?? [];
  const ready = fleet.filter((d) => d.status === "READY" && d.attestation === "VALID").length;
  const charted = runs.slice(0, 12).reverse();
  const short = (runId: string) => runId.replace(/^(RUN|DEMO)-/, "");
  const hl = (runId: string) => !DEMO || mine.has(runId);
  const simulated = <Badge tone="warn">Simulated</Badge>;
  return (
    <div className="analytics">
      <div className="page-head">
        <div>
          <h1>Analytics</h1>
          <p className="hint">
            How quickly incidents were closed and how many attacks were stopped.{" "}
            {DEMO
              ? `Computed from the ${recorded.length} recorded simulator runs and the runs played in this browser`
              : "Computed from the incidents closed on this gateway and stored in SQLite"}
            ; simulation only, no real-world performance claims.
          </p>
        </div>
        <Badge tone="warn">Simulated data</Badge>
      </div>
      {runs.length ? (
        <>
          <div className="kpis">
            <Kpi
              label="Mean response time"
              value={fmt(a.meanResponseS, " s")}
              sub="detection → resolution"
            />
            <Kpi label="Incidents resolved" value={a.resolved} sub={`${a.total} total`} tone="ok" />
            <Kpi
              label="Attacks stopped"
              value={a.attacksStopped}
              sub="GNSS spoofing, rejected commands, forged telemetry"
              tone={a.attacksStopped ? "crit" : ""}
            />
            <Kpi label="Avg final trust" value={fmt(a.meanFinalTrust)} sub="responder at closure" />
            <Kpi
              label="Fleet availability"
              value={fleet.length ? `${ready}/${fleet.length}` : "—"}
              sub="ready with valid attestation, now"
            />
            <Kpi
              label="Avg battery after mission"
              value={fmt(a.meanBatteryPct, " %")}
              sub="responding unit"
            />
            <Kpi label="Water used" value={`${a.waterUsedL.toFixed(1)} L`} sub="fire responses" />
          </div>
          <div className="chart-row">
            <Card title="Response time per run (s)" right={simulated}>
              <BarChart
                tone="info"
                unit="s"
                bars={charted
                  .filter((r) => r.responseTimeS !== null)
                  .map((r) => ({
                    key: r.runId,
                    label: short(r.runId),
                    value: r.responseTimeS ?? 0,
                    hl: hl(r.runId),
                  }))}
              />
              <p className="hint">
                {DEMO && "Faded bars are recorded runs; bright bars were played in this browser. "}
                Resolved runs only. Time waiting for human approval is included, so a slower
                approval lengthens the response.
              </p>
            </Card>
            <Card title="Attacks stopped per run" right={simulated}>
              <BarChart
                tone="crit"
                unit="attacks"
                bars={charted.map((r) => ({
                  key: r.runId,
                  label: short(r.runId),
                  value: r.attacksStopped ?? 0,
                  hl: hl(r.runId),
                }))}
              />
              <p className="hint">
                Each stopped attack is a recorded security event in that run&apos;s hash-chained
                audit log.
              </p>
            </Card>
          </div>
          <Card title="Mission records" hint="Newest first">
            <table className="table">
              <thead>
                <tr>
                  <th>Run</th>
                  <th>Incident</th>
                  <th>Scenario</th>
                  <th>Unit</th>
                  <th>Outcome</th>
                  <th>Response</th>
                  <th>Attacks stopped</th>
                  <th>Final trust</th>
                  <th>Advice</th>
                  <th>Data</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.runId}>
                    <td className="mono">{r.runId}</td>
                    <td className="mono">{r.incidentId}</td>
                    <td>{r.title}</td>
                    <td className="mono">{r.unitId ?? "—"}</td>
                    <td>
                      <Badge tone={r.outcome === "RESOLVED" ? "ok" : "warn"}>{r.outcome}</Badge>
                    </td>
                    <td>{fmt(r.responseTimeS, " s", 1)}</td>
                    <td>{r.attacksStopped ?? "—"}</td>
                    <td>{fmt(r.finalTrust)}</td>
                    <td>
                      {r.adviceSource === "LIVE"
                        ? "AI"
                        : r.adviceSource === "RULES"
                          ? "Rules"
                          : "—"}
                    </td>
                    <td className={hl(r.runId) ? "" : "muted"}>
                      {DEMO ? (mine.has(r.runId) ? "Played here" : "Recorded run") : "Simulation"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      ) : (
        <Card title="No incidents yet">
          <Empty>Finish a run to see analytics.</Empty>
        </Card>
      )}
    </div>
  );
}
