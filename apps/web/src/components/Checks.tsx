import type { CheckRow } from "../lib/mission.js";

const LABEL: Record<string, string> = {
  KEY: "Key enrolled and bound to issuer",
  SIGNATURE: "Ed25519 signature valid",
  FRESHNESS: "Within time-to-live",
  NONCE: "Nonce never seen (no replay)",
  ROLE: "Role may issue this command",
  POLICY: "Drone-side safety policy",
};

export function Checks(props: { checks: CheckRow[] }) {
  return (
    <ul className="checks">
      {props.checks.map((c) => (
        <li key={c.name} className={c.status.toLowerCase()}>
          <span className="check-dot" />
          <span className="check-name">{c.name}</span>
          <span className="check-label">{LABEL[c.name] ?? ""}</span>
          {c.status !== "PASS" && <span className="check-detail">{c.detail ?? c.status}</span>}
        </li>
      ))}
    </ul>
  );
}
