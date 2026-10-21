import type { CommandType, Role } from "@edr/protocol";

/** Which roles may sign which commands. Actuating payloads is reserved for the incident commander. */
export const ROLE_PERMISSIONS: Record<Role, readonly CommandType[]> = {
  INCIDENT_COMMANDER: ["PUMP_SET", "PAYLOAD_RELEASE", "LOUDSPEAKER", "STROBE", "RTB", "HOLD"],
  OPERATOR: ["LOUDSPEAKER", "STROBE", "RTB", "HOLD"],
  SYSTEM: ["RTB", "HOLD"],
  VIEWER: [],
};

export const canIssue = (role: Role, type: CommandType): boolean =>
  ROLE_PERMISSIONS[role].includes(type);
