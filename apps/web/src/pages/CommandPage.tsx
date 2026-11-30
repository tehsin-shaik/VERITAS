import { lazy, Suspense, useEffect, useState } from "react";
import type { MissionSnapshot, OperatorView, PresetView } from "@edr/protocol";
import type { MissionStore } from "../state/store.js";
import { Card, Badge, Meter, Empty } from "../components/ui.js";
import { Timeline } from "../components/Timeline.js";
import { Stepper } from "../components/Stepper.js";
import { Checks } from "../components/Checks.js";
import { DroneFeed } from "../components/DroneFeed.js";
import { Spark } from "../components/Spark.js";
import { AdviceBlock, AskPanel } from "../components/Advice.js";
import { AutopilotCard } from "../components/Autopilot.js";
import { Briefing } from "../components/Briefing.js";
import { StoryCaption } from "../components/StoryCaption.js";
import { api } from "../lib/api.js";
import {
  assignedDrone,
  checksOf,
  fmtT,
  gnssOffsetM,
  navSource,
  trustTone,
} from "../lib/mission.js";
import { fmtReading, humanText } from "../lib/wording.js";

/** three.js is most of the bundle; load it only when the twin is shown. */
const Twin = lazy(() => import("../twin/Twin.js").then((m) => ({ default: m.Twin })));

const SEVERITY_TONE: Record<string, "crit" | "warn" | "info"> = {
  CRITICAL: "crit",
  HIGH: "crit",
  MEDIUM: "warn",
  LOW: "info",
};

export function CommandPage(props: {
  store: MissionStore;
  operator: OperatorView | null;
  onTrack: (id: string) => void;
  tracked: string | null;
  /** Shown in the twin while no mission has started. */
  preview: MissionSnapshot | null;
  /** The scenario picked in the header, briefed before Start. */
  preset: PresetView | undefined;
}) {
  const { snapshot: s, events, sensorHistory, advice } = props.store;
  const d = assignedDrone(s);
  const site = s ?? props.preview;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [story, setStory] = useState(
    () => typeof localStorage === "undefined" || localStorage.getItem("edr.story") !== "off",
  );
  const [flash, setFlash] = useState<number | null>(null);
  useEffect(() => {
    if (flash === null) return;
    const id = setTimeout(() => setFlash(null), 2500);
    return () => clearTimeout(id);
  }, [flash]);
  const toggleStory = (on: boolean) => {
    localStorage.setItem("edr.story", on ? "on" : "off");
    setStory(on);
  };
  const jump = (seq: number) => {
    setFlash(seq);
    document.getElementById(`ev-${seq}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };
  const fleet = s ?? props.preview;
  const verdict = [...events]
    .reverse()
    .find((e) => e.type === "COMMAND_ACCEPTED" || e.type === "COMMAND_REJECTED");
  const recommendation = [...events].reverse().find((e) => e.type === "RECOMMENDATION");
  const stateSince = [...events].reverse().find((e) => e.type === "STATE")?.t;
  const awaiting = s?.state === "AWAITING_APPROVAL";
  const authorized = s?.state === "MITIGATING" || (s?.terminal && s.state === "RESOLVED");
  const active = Boolean(s && !s.terminal && s.state !== "IDLE");

  const interlocks =
    s && d
      ? [
          { ok: d.trust >= 70, text: `Responder trust ${Math.round(d.trust)} ≥ 70` },
          { ok: d.attestation === "VALID", text: "Firmware attestation valid" },
          { ok: !d.gnssIsolated || d.trust >= 70, text: `Navigation: ${navSource(d)}` },
          {
            ok: props.operator?.role === "INCIDENT_COMMANDER",
            text: "Approver is the incident commander",
          },
          ...(s.incident.energized
            ? [{ ok: true, text: "Energized equipment: mist only (level ≤ 2)" }]
            : []),
        ]
      : [];

  const approve = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.approve();
      if (!r.approved) setError(r.verdict?.text ?? "approval blocked");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="command-grid">
      <div className="side">
        {!s && (
          <Card title="Scenario briefing" hint="What this run shows, and what to watch">
            <Briefing preset={props.preset} site={props.preview} />
          </Card>
        )}
        {s && (
          <Card
            title="Active incident"
            hint="What is happening, and where"
            right={
              s && (
                <span className="inc-id">
                  <span className="mono muted">{s.incident.id}</span>
                  <Badge
                    tone={
                      active
                        ? (SEVERITY_TONE[s.incident.severity] ?? "warn")
                        : s.state === "ABORTED"
                          ? "crit"
                          : "ok"
                    }
                  >
                    {active ? s.incident.severity : s.state.replaceAll("_", " ")}
                  </Badge>
                </span>
              )
            }
          >
            {s ? (
              <>
                <p className="lead">{s.incident.title}</p>
                {s.incident.location && <p className="muted small">{s.incident.location}</p>}
                <div className="sensor-grid">
                  <div className="sensor">
                    <span>State</span>
                    <strong className="state-val">
                      {s.state.replaceAll("_", " ").toLowerCase()}
                    </strong>
                    {stateSince !== undefined && (
                      <span className="small">since T+{fmtT(stateSince)}</span>
                    )}
                  </div>
                  <div className="sensor">
                    <span>Hazard radius</span>
                    <strong>{s.incident.hazardRadiusM} m</strong>
                    <span className="small">
                      {s.incident.energized
                        ? "energized equipment"
                        : s.incident.category.toLowerCase()}
                    </span>
                  </div>
                  {s.sensors.map((x) => (
                    <div key={x.id} className={`sensor ${x.value >= x.alarmAt ? "alarm" : ""}`}>
                      <span>{x.label}</span>
                      <strong>{fmtReading(x.value, x.unit)}</strong>
                      <Spark points={sensorHistory[x.id] ?? []} alarmAt={x.alarmAt} />
                    </div>
                  ))}
                </div>
              </>
            ) : null}
          </Card>
        )}

        {s && (
          <Card
            title="Recommendation"
            hint={advice?.source === "LIVE" ? "AI-assisted analysis" : "Rule-based analysis"}
            className={awaiting ? "attention" : ""}
          >
            {s && recommendation ? (
              <>
                {awaiting || !authorized ? (
                  <p className={`rec-tag ${s.terminal ? "muted" : "warn"}`}>
                    {s.terminal ? "Not executed · mission closed" : "Requires human authorization"}
                  </p>
                ) : (
                  <p className="rec-tag ok">Authorized · mitigation executed</p>
                )}
                <p className="lead">{recommendation.text}</p>
                {advice ? (
                  <AdviceBlock advice={advice} />
                ) : (
                  <p className="muted small">
                    Advisor is analysing; the plan does not wait for it.
                  </p>
                )}
                <ul className="interlocks">
                  {interlocks.map((i) => (
                    <li key={i.text} className={i.ok ? "ok" : "crit"}>
                      {i.ok ? "✓" : "✕"} {i.text}
                    </li>
                  ))}
                </ul>
                {s.handsFree && (
                  <p className="muted small">
                    Hands-free mode: the commander approves automatically.
                  </p>
                )}
                <button
                  className="primary"
                  disabled={!awaiting || busy || !props.operator}
                  onClick={approve}
                >
                  {awaiting
                    ? `Approve as ${props.operator?.name ?? "…"}`
                    : s.terminal
                      ? "Mission closed"
                      : "Approval not pending"}
                </button>
                {error && <p className="error">{error}</p>}
                {verdict && (
                  <>
                    <p className="muted small">Last command: {humanText(verdict.text)}</p>
                    <Checks checks={checksOf(verdict)} />
                  </>
                )}
              </>
            ) : (
              <Empty>A recommendation appears after the on-scene assessment.</Empty>
            )}
          </Card>
        )}

        <Card title="Ask the advisor" hint="Answers come from mission facts; labelled AI or rules">
          <AskPanel enabled={Boolean(props.operator)} />
        </Card>

        {s && (
          <Card title="Telemetry trust" hint="Can the responder's data be trusted?">
            {d && s ? (
              <>
                {d.status === "QUARANTINED" ? (
                  <div className="trust-row">
                    <Badge tone="crit">Quarantined</Badge>
                    <span className="muted">
                      {d.id} {d.name} · its data is no longer used
                    </span>
                  </div>
                ) : (
                  <>
                    <div className="trust-row">
                      <strong className={`trust-num ${trustTone(d.trust)}`}>
                        {Math.round(d.trust)}
                      </strong>
                      <span className="muted">
                        /100 · {d.id} {d.name}
                      </span>
                    </div>
                    <Meter value={d.trust} tone={trustTone(d.trust)} marks={[25, 70, 80]} />
                  </>
                )}
                <dl className="kv">
                  <dt>GNSS</dt>
                  <dd className={d.gnssIsolated ? "crit" : ""}>
                    {d.gnssIsolated
                      ? `Isolated · fix ${Math.round(gnssOffsetM(d))} m off`
                      : "Nominal"}
                  </dd>
                  <dt>Navigation</dt>
                  <dd>{navSource(d)}</dd>
                  {d.gnssIsolated && (
                    <>
                      <dt>Contained</dt>
                      <dd className="small">
                        GNSS stays excluded; trust recovers because navigation no longer uses it
                      </dd>
                    </>
                  )}
                  <dt>Rejected</dt>
                  <dd>
                    {s.security.commandsRejected} commands · {s.security.telemetryRejected} frames
                  </dd>
                </dl>
              </>
            ) : (
              <Empty>Shown once a drone is dispatched.</Empty>
            )}
          </Card>
        )}

        {s?.autopilot && <AutopilotCard autopilot={s.autopilot} />}
      </div>
      <div className="main-col">
        <Card
          title="Digital twin"
          hint={site ? `${site.incident.assetName} · generated site` : "Generated site"}
          className="twin-card"
          right={
            <label className="check small" title="Captions for the key moments of the run">
              <input
                type="checkbox"
                checked={story}
                onChange={(e) => toggleStory(e.target.checked)}
              />{" "}
              Story mode
            </label>
          }
        >
          <Suspense fallback={<div className="twin-loading">Loading 3D twin…</div>}>
            <Twin store={props.store} tracked={props.tracked} preview={props.preview} />
          </Suspense>
          {d && <DroneFeed snapshot={s} />}
          {story && s && (
            <StoryCaption events={events} onJump={jump} onClose={() => toggleStory(false)} />
          )}
        </Card>
        <div className="stepper-row">
          <Stepper state={s?.state} events={events} />
        </div>
        <div className="below-twin">
          <Card title="Mission events" hint="Newest first" className="events-card">
            <Timeline
              events={events}
              filter={(e) => e.kind !== "SENSOR"}
              limit={120}
              highlight={flash}
            />
          </Card>
          <Card title="Fleet" hint="Battery and trust · click to track" className="fleet-card">
            {fleet ? (
              <ul className="fleet-list">
                {fleet.drones.map((x) => (
                  <li key={x.id}>
                    <button
                      className={`fleet-row ${props.tracked === x.id ? "tracked" : ""} st-${x.status.toLowerCase()}`}
                      onClick={() => props.onTrack(x.id)}
                    >
                      <span
                        className={`dot ${x.status === "QUARANTINED" ? "crit" : x.id === fleet.assignedId ? "info" : x.status === "MAINTENANCE" ? "muted" : "ok"}`}
                      />
                      <span className="fleet-id">
                        <strong>{x.id}</strong>
                        <span className="fleet-name">
                          {x.name} ·{" "}
                          {x.id === fleet.assignedId ? "responder" : x.status.toLowerCase()}
                        </span>
                      </span>
                      <Meter value={x.batteryPct} tone={x.batteryPct > 45 ? "ok" : "crit"} />
                      <span className="num">{Math.round(x.batteryPct)}</span>
                      {x.status === "QUARANTINED" ? (
                        <span className="num crit">quarantined</span>
                      ) : (
                        <span className={`num ${trustTone(x.trust)}`}>
                          trust {Math.round(x.trust)}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty>Fleet appears when a scenario is loaded.</Empty>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
