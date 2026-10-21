import type { KeyObject } from "node:crypto";
import type { CommandEnvelope, UnsignedCommand } from "@edr/protocol";
import { canonicalJson } from "./canonical.js";
import { signBytes } from "./keys.js";

/** Bytes covered by the signature: every envelope field except `sig`. */
export function commandSigningPayload(cmd: UnsignedCommand | CommandEnvelope): string {
  const unsigned: Partial<CommandEnvelope> = { ...cmd };
  delete unsigned.sig;
  return canonicalJson(unsigned);
}

export function signCommand(cmd: UnsignedCommand, privateKey: KeyObject): CommandEnvelope {
  return { ...cmd, sig: signBytes(commandSigningPayload(cmd), privateKey) };
}
