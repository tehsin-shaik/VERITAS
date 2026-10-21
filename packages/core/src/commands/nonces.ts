/** Remembers accepted nonces per key until the command could no longer pass the freshness check. */
export class NonceStore {
  private readonly seen = new Map<string, number>();

  has(keyId: string, nonce: string): boolean {
    return this.seen.has(`${keyId}:${nonce}`);
  }

  commit(keyId: string, nonce: string, expiresAtMs: number): void {
    this.seen.set(`${keyId}:${nonce}`, expiresAtMs);
  }

  prune(nowMs: number): void {
    for (const [k, exp] of this.seen) if (exp < nowMs) this.seen.delete(k);
  }

  get size(): number {
    return this.seen.size;
  }
}
