import { useState } from "react";
import type { OperatorView } from "@edr/protocol";
import type { MissionStore } from "../state/store.js";
import { Card, Badge, Meter, Empty } from "../components/ui.js";
import { Checks } from "../components/Checks.js";
import { api, type CheckView } from "../lib/api.js";
import { navSource, trustTone } from "../lib/mission.js";

const COMMANDS: { type: string; label: string; params: Record<string, number | string> }[] = [
  { type: "HOLD", label: "Hold position", params: {} },
  { type: "RTB", label: "Return to base", params: {} },
  { type: "STROBE", label: "Strobe on", params: { on: 1 } },
  {
    type: "LOUDSPEAKER",
    label: "Loudspeaker 85 dB",
    params: { message: "Keep clear of the area", db: 85 },
  },
  { type: "PUMP_SET", label: "Pump level 2 (mist)", params: { level: 2 } },
  { type: "PUMP_SET", label: "Pump level 3 (jet)", params: { level: 3 } },
];

export function FleetPage(props: { store: MissionStore; operator: OperatorView | null }) {
  const s = props.store.snapshot;
  const [target, setTarget] = useState<string>("");
  const [cmd, setCmd] = useState(0);
  const [result, setResult] = useState<{
    accepted: boolean;
    reason: string | null;
    checks: CheckView[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!s)
    return (
      <Card title="Fleet">
        <Empty>Start a scenario to load the fleet.</Empty>
      </Card>
    );
  const droneId = target || s.assignedId || s.drones[0]?.id || "";

  const send = async () => {
    setError(null);
    const c = COMMANDS[cmd]!;
    try {
      setResult(await api.command(c.type, c.params, droneId));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const quarantine = async (id: string) => {
    try {
      await api.quarantine(id);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="page-grid">
      <Card title="Drones" hint="Health, attestation and trust" className="wide">
        <table className="table">
          <thead>
            <tr>
              <th>Drone</th>
              <th>Role</th>
              <th>Status</th>
              <th>Attestation</th>
              <th>Battery</th>
              <th>Tank</th>
              <th>Trust</th>
              <th>Navigation</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {s.drones.map((d) => (
              <tr key={d.id}>
                <td>
                  <strong>{d.id}</strong>
                  {d.id === s.assignedId && <Badge tone="info">responder</Badge>}
                </td>
                <td>
                  {d.name}
                  <div className="muted small">
                    {d.capabilities.join(", ").toLowerCase().replaceAll("_", " ")}
                  </div>
                </td>
                <td>
                  <Badge
                    tone={
                      d.status === "QUARANTINED"
                        ? "crit"
                        : d.status === "MAINTENANCE"
                          ? "warn"
                          : "ok"
                    }
                  >
                    {d.status}
                  </Badge>
                </td>
                <td>
                  <Badge tone={d.attestation === "VALID" ? "ok" : "warn"}>{d.attestation}</Badge>
                </td>
                <td className="cell-meter">
                  <Meter value={d.batteryPct} tone={d.batteryPct > 45 ? "ok" : "warn"} />
                  <span>{Math.round(d.batteryPct)}%</span>
                </td>
                <td>{d.tankL ? `${d.waterL} / ${d.tankL} L` : "—"}</td>
                {d.status === "QUARANTINED" ? (
                  <td>
                    <Badge tone="crit">Quarantined</Badge>
                  </td>
                ) : (
                  <td className="cell-meter">
                    <Meter value={d.trust} tone={trustTone(d.trust)} marks={[70, 80]} />
                    <span>{Math.round(d.trust)}</span>
                  </td>
                )}
                <td>{navSource(d)}</td>
                <td>
                  {props.operator?.role === "INCIDENT_COMMANDER" &&
                    d.status !== "QUARANTINED" &&
                    !s.terminal && (
                      <button className="ghost danger" onClick={() => quarantine(d.id)}>
                        Quarantine
                      </button>
                    )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Card
        title="Dispatch ranking"
        hint="Hard gates first, then capability, battery, trust and ETA"
      >
        {s.ranking.length ? (
          <ol className="ranking">
            {s.ranking.map((r) => (
              <li key={r.droneId} className={r.eligible ? "" : "ineligible"}>
                <strong>{r.droneId}</strong>
                <span>{r.eligible ? `score ${r.score} · ETA ${r.etaS} s` : "excluded"}</span>
                <span className="muted small">{r.reasons.join(" · ")}</span>
              </li>
            ))}
          </ol>
        ) : (
          <Empty>Ranking appears after the incident is analysed.</Empty>
        )}
      </Card>

      <Card
        title="Signed command console"
        hint={`Signed in the gateway as ${props.operator?.name ?? "nobody"}; verified on the drone`}
      >
        <div className="form-row">
          <label>
            Drone
            <select value={droneId} onChange={(e) => setTarget(e.target.value)}>
              {s.drones.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.id} {d.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Command
            <select value={cmd} onChange={(e) => setCmd(Number(e.target.value))}>
              {COMMANDS.map((c, i) => (
                <option key={c.label} value={i}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <button className="primary" disabled={!props.operator || s.terminal} onClick={send}>
            Sign and send
          </button>
        </div>
        {error && <p className="error">{error}</p>}
        {result && (
          <>
            <p className={result.accepted ? "ok" : "crit"}>
              {result.accepted ? "Accepted by drone" : `Rejected: ${result.reason}`}
            </p>
            <Checks checks={result.checks} />
          </>
        )}
      </Card>
    </div>
  );
}
