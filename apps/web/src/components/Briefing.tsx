import type { MissionSnapshot, PresetView } from "@edr/protocol";

/** What each recorded attack does and what the viewer should watch for. */
const ATTACKS: Record<string, { name: string; watch: string }> = {
  "gnss-jump": {
    name: "GNSS jump",
    watch:
      "The GPS fix leaps hundreds of metres. The physics check excludes GNSS and the drone flies on visual odometry and IMU.",
  },
  "gnss-drift": {
    name: "GNSS drift",
    watch:
      "The GPS fix is dragged off course slowly. Signal and cross-sensor checks catch it and GNSS is excluded.",
  },
  "command-replay": {
    name: "Command replay",
    watch:
      "After you approve, an attacker resends that signed command. The drone rejects the reused nonce.",
  },
  "command-tamper": {
    name: "Command tampering",
    watch:
      "An attacker alters an approved command. The signature no longer matches and the drone rejects it.",
  },
  "telemetry-forgery": {
    name: "Forged telemetry",
    watch: "Frames claiming a near-empty battery arrive without a valid signature and are dropped.",
  },
  "rogue-peer": {
    name: "Rogue transmitter",
    watch:
      "An unenrolled radio sends heartbeats as the responder. Every peer rejects the signature.",
  },
  "peer-position-lie": {
    name: "Lying drone",
    watch:
      "The responder signs false positions. Its peers outvote it, it is quarantined and the reserve takes over.",
  },
  "false-accuser": {
    name: "False accuser",
    watch:
      "A compromised drone objects to every peer. The others contradict it and its votes stop counting.",
  },
};

export function Briefing(props: { preset: PresetView | undefined; site: MissionSnapshot | null }) {
  const { preset, site } = props;
  if (!preset) return <p className="empty">Loading scenarios…</p>;
  return (
    <div className="briefing">
      {site && (
        <>
          <p className="lead">{site.incident.title}</p>
          <p className="muted small">
            {site.incident.location} · {site.drones.length} drones on the pad
          </p>
        </>
      )}
      <p>{preset.summary}.</p>
      <h3>{preset.attacks.length ? "Attacks in this run" : "No attack in this run"}</h3>
      {preset.attacks.length > 0 && (
        <ul className="brief-attacks">
          {preset.attacks.map((a) => (
            <li key={a}>
              <strong>{ATTACKS[a]?.name ?? a}</strong>
              <span>{ATTACKS[a]?.watch ?? ""}</span>
            </li>
          ))}
        </ul>
      )}
      <h3>How a run goes</h3>
      <ol className="brief-steps">
        <li>Site sensors detect the incident and the best eligible drone is dispatched.</li>
        <li>Every frame is checked: signatures, physics, GNSS against visual odometry and IMU.</li>
        <li>On scene, VERITAS recommends an action. Nothing runs until you approve it.</li>
      </ol>
      <p className="muted small">
        Pick another scenario at the top right, then press Start scenario.
      </p>
    </div>
  );
}
