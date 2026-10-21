import type { MissionStore } from "../state/store.js";
import { Card, Stat, Empty } from "../components/ui.js";

export function AnalyticsPage(props: { store: MissionStore }) {
  const runs = props.store.incidents;
  const resolved = runs.filter((r) => r.outcome === "RESOLVED");
  const times = resolved.map((r) => r.responseTimeS ?? 0);
  const max = Math.max(1, ...times);
  return (
    <div className="page-grid">
      <Card
        title="Session summary"
        hint="Runs since the gateway started (simulation)"
        className="wide"
      >
        {runs.length ? (
          <div className="stats">
            <Stat label="Runs" value={runs.length} />
            <Stat label="Resolved" value={resolved.length} tone="ok" />
            <Stat
              label="Aborted"
              value={runs.length - resolved.length}
              tone={runs.length > resolved.length ? "warn" : ""}
            />
            <Stat
              label="Mean response"
              value={
                times.length
                  ? `${(times.reduce((a, b) => a + b, 0) / times.length).toFixed(1)} s`
                  : "—"
              }
            />
          </div>
        ) : (
          <Empty>Finish a run to see analytics.</Empty>
        )}
      </Card>
      <Card title="Response time by run" hint="Detection to resolution" className="wide">
        {resolved.length ? (
          <ul className="bars">
            {resolved.map((r) => (
              <li key={r.runId}>
                <span className="mono">{r.runId}</span>
                <span className="muted">{r.title}</span>
                <span className="bar">
                  <span style={{ width: `${((r.responseTimeS ?? 0) / max) * 100}%` }} />
                </span>
                <span className="mono">{r.responseTimeS} s</span>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>No resolved runs yet.</Empty>
        )}
      </Card>
    </div>
  );
}
