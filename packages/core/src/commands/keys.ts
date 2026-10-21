import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
  type KeyObject,
} from "node:crypto";
import type { Role } from "@edr/protocol";

/** DER prefix of a PKCS#8 Ed25519 private key; the 32-byte seed follows it. */
const PKCS8_ED25519_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

export interface KeyPair {
  privateKey: KeyObject;
  publicKey: KeyObject;
}

export function generateKeyPair(): KeyPair {
  return generateKeyPairSync("ed25519");
}

/** Key pair from a 32-byte seed (hex). Used so simulated identities are reproducible from the scenario seed. */
export function keyPairFromSeed(seedHex: string): KeyPair {
  const seed = Buffer.from(seedHex, "hex");
  if (seed.length !== 32) throw new RangeError("Ed25519 seed must be 32 bytes");
  const privateKey = createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]),
    format: "der",
    type: "pkcs8",
  });
  return { privateKey, publicKey: createPublicKey(privateKey) };
}

export function publicKeyHex(key: KeyObject): string {
  return key.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
}

export function signBytes(data: string, privateKey: KeyObject): string {
  return sign(null, Buffer.from(data, "utf8"), privateKey).toString("hex");
}

export function verifyBytes(data: string, sigHex: string, publicKey: KeyObject): boolean {
  try {
    return verify(null, Buffer.from(data, "utf8"), publicKey, Buffer.from(sigHex, "hex"));
  } catch {
    return false;
  }
}

export interface KeyRecord {
  keyId: string;
  /** Operator id for command keys, drone id for telemetry keys. */
  ownerId: string;
  role: Role;
  publicKey: KeyObject;
  revoked?: boolean;
}

/** Enrolled public keys. Only public halves live here; private keys stay with their owner. */
export class KeyRing {
  private readonly keys = new Map<string, KeyRecord>();

  add(record: KeyRecord): void {
    if (this.keys.has(record.keyId)) throw new Error(`duplicate key id ${record.keyId}`);
    this.keys.set(record.keyId, record);
  }

  get(keyId: string): KeyRecord | undefined {
    return this.keys.get(keyId);
  }

  revoke(keyId: string): void {
    const k = this.keys.get(keyId);
    if (k) k.revoked = true;
  }
}
