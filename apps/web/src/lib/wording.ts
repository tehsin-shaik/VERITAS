/** Plain-language wording for event text and readings. The raw text is still shown on hover. */

const COMMAND_NOUN: Record<string, string> = {
  PUMP_SET: "Pump command",
  PAYLOAD_RELEASE: "Payload release",
  LOUDSPEAKER: "Loudspeaker command",
  STROBE: "Strobe command",
  RTB: "Return-to-base command",
  HOLD: "Hold command",
};

const COMMAND_SHORT: Record<string, string> = {
  PUMP_SET: "Pump",
  PAYLOAD_RELEASE: "Payload release",
  LOUDSPEAKER: "Loudspeaker",
  STROBE: "Strobe",
  RTB: "Return to base",
  HOLD: "Hold",
};

const TRUST_BAND: Record<string, string> = {
  NOMINAL: "nominal",
  NO_DISPATCH: "dispatch blocked",
  NO_ACTUATION: "actuation blocked",
  QUARANTINE: "quarantine",
};

export const capitalize = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** `AWAITING_APPROVAL` -> `Awaiting approval`. */
export const stateLabel = (state: string): string =>
  capitalize(state.toLowerCase().replaceAll("_", " "));

/** `PUMP_SET {level: 2}` -> `Pump level 2`. */
export function commandLabel(type: string, params: Record<string, unknown> = {}): string {
  if (type === "PUMP_SET" && params.level !== undefined)
    return `Pump level ${String(params.level)}`;
  const name = COMMAND_SHORT[type] ?? stateLabel(type);
  const extra = Object.entries(params)
    .map(([k, v]) => `${k} ${String(v)}`)
    .join(", ");
  return extra ? `${name} (${extra})` : name;
}

export function humanText(text: string): string {
  return text
    .replace(
      /\b([A-Z]+(?:_[A-Z]+)*) -> ([A-Z]+(?:_[A-Z]+)*)\b/g,
      (_, from: string, to: string) => `${stateLabel(from)} → ${stateLabel(to)}`,
    )
    .replace(
      /(trust \d+): (NOMINAL|NO_DISPATCH|NO_ACTUATION|QUARANTINE)\b/g,
      (_, trust: string, band: string) => `${trust}: ${TRUST_BAND[band] ?? band}`,
    )
    .replace(/rejected: (?:KEY|SIGNATURE|FRESHNESS|NONCE|ROLE|POLICY): /g, "rejected: ")
    .replace(/sent ([a-z_]+) of cmd-[0-9a-f]+/g, (_, kind: string) =>
      kind === "command_replay"
        ? "sent a replay of an earlier command"
        : `sent ${kind.replaceAll("_", " ")} of an earlier command`,
    )
    .replace(
      /\b(PUMP_SET|PAYLOAD_RELEASE|LOUDSPEAKER|STROBE|RTB|HOLD)\b/g,
      (c: string) => COMMAND_NOUN[c] ?? c,
    );
}

/** One format for sensor readings: `42.11, " C"` -> `42.1 °C`, unitless indices keep 2 decimals. */
export function fmtReading(value: number, unit: string): string {
  const u = unit.trim();
  const v = Number(value.toFixed(u ? 1 : 2));
  if (u === "C") return `${v} °C`;
  return u ? `${v} ${u}` : String(v);
}
