import { lazy, Suspense, useEffect, useState } from "react";
import type { MissionSnapshot, OperatorView, PresetView } from "@edr/protocol";
import type { MissionStore } from "../state/store.js";
import type { CameraMode } from "../twin/Twin.js";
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
  /** Camera mode forced by the guided intro. */
  camera?: CameraMode | undefined;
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
  const [feed, setFeed] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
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

  const ready = fleet
    ? fleet.drones.filter((x) => x.status === "READY" || x.status === "ASSIGNED").length
    : 0;
  const tiles: [string, string, string][] = [
    ["State", s ? s.state.replaceAll("_", " ").toLowerCase() : "ready to start", ""],
    ["Mission time", s ? `T+${fmtT(s.t)}` : "T+0:00", ""],
    ["Responder", d ? d.id : "not assigned", d ? "info" : ""],
    ["Trust", d ? String(Math.round(d.trust)) : "–", d ? trustTone(d.trust) : ""],
    ["Navigation", d ? navSource(d) : "–", d?.gnssIsolated ? "warn" : ""],
    ["Fleet ready", fleet ? `${ready}/${fleet.drones.length}` : "–", ready >= 2 ? "ok" : "warn"],
  ];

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
    <div className="cine">
      <div className="cine-twin">
        <Suspense fallback={<div className="twin-loading">Loading 3D twin…</div>}>
          <Twin
            store={props.store}
            tracked={props.tracked}
            preview={props.preview}
            camera={props.camera}
          />
        </Suspense>
        {d && feed && <DroneFeed snapshot={s} />}
        {story && s && (
          <StoryCaption events={events} onJump={jump} onClose={() => toggleStory(false)} />
        )}
        {d && (
          <button
            className={`feed-toggle small ${feed ? "active" : ""}`}
            title="Responder's onboard camera (synthetic)"
            onClick={() => setFeed((v) => !v)}
          >
            Camera
          </button>
        )}
        <label className="check small story-toggle" title="Captions for the key moments of the run">
          <input type="checkbox" checked={story} onChange={(e) => toggleStory(e.target.checked)} />{" "}
          Story mode
        </label>
        <div className="hud-bottom">
          <Stepper state={s?.state} events={events} />
        </div>
      </div>
      <div className="side hud-left">
        {!s && (
          <Card title="Scenario briefing" hint="What this run shows, and what to watch">
            <Briefing preset={props.preset} site={props.preview} />
          </Card>
        )}
        {s && (
          <Card
            title="Incident"
            hint={advice?.source === "LIVE" ? "AI-assisted analysis" : "Rule-based analysis"}
            className={awaiting ? "attention" : ""}
            right={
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
            }
          >
            <p className="lead">{s.incident.title}</p>
            {s.incident.location && <p className="muted small">{s.incident.location}</p>}
            <div className="sensor-grid">
              <div className="sensor">
                <span>State</span>
                <strong className="state-val">{s.state.replaceAll("_", " ").toLowerCase()}</strong>
                {stateSince !== undefined && (
                  <span className="small">since T+{fmtT(stateSince)}</span>
                )}
              </div>
              <div className="sensor">
                <span>Hazard radius</span>
                <strong>{s.incident.hazardRadiusM} m</strong>
                <span className="small">
                  {s.incident.energized ? "energized equipment" : s.incident.category.toLowerCase()}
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
            {d && (
              <div className="trust-strip" title="Can the responder's data be trusted?">
                {d.status === "QUARANTINED" ? (
                  <>
                    <Badge tone="crit">Quarantined</Badge>
                    <span className="muted small">{d.id} · its data is no longer used</span>
                  </>
                ) : (
                  <>
                    <strong className={`trust-num ${trustTone(d.trust)}`}>
                      {Math.round(d.trust)}
                    </strong>
                    <Meter value={d.trust} tone={trustTone(d.trust)} marks={[25, 70, 80]} />
                    <span className="small muted">
                      {d.id} · {navSource(d)}
                      {d.gnssIsolated
                        ? ` · GNSS isolated (${Math.round(gnssOffsetM(d))} m off)`
                        : ""}
                    </span>
                  </>
                )}
              </div>
            )}
            {recommendation ? (
              <div className="rec-section">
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
              </div>
            ) : (
              <p className="empty">A recommendation appears after the on-scene assessment.</p>
            )}
          </Card>
        )}

        <button className="ask-toggle" onClick={() => setAskOpen((v) => !v)}>
          {askOpen ? "▾" : "▸"} Ask the advisor
          <span className="muted small"> · answers from mission facts</span>
        </button>
        {askOpen && (
          <Card
            title="Ask the advisor"
            hint="Answers come from mission facts; labelled AI or rules"
          >
            <AskPanel enabled={Boolean(props.operator)} />
          </Card>
        )}

        {s?.autopilot && <AutopilotCard autopilot={s.autopilot} />}
      </div>
      <div className="hud-right">
        <Card
          title="Mission status"
          hint={site ? `${site.incident.assetName} · generated site` : "Generated site"}
        >
          <div className="tiles">
            {tiles.map(([k, v, tone]) => (
              <div key={k} className="tile">
                <span className="tile-k">{k}</span>
                <strong className={`tile-v ${tone}`}>{v}</strong>
              </div>
            ))}
          </div>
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
        <Card title="Mission events" hint="Newest first" className="events-card hud-events">
          <Timeline
            events={events}
            filter={(e) => e.kind !== "SENSOR"}
            limit={120}
            highlight={flash}
          />
        </Card>
      </div>
    </div>
  );
}
