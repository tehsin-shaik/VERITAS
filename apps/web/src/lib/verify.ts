/** Recomputes the audit hash chain in the browser, independently of the gateway. */
export interface AuditRecordView {
  seq: number;
  prevHash: string;
  hash: string;
  event: { seq: number; t: number; kind: string; severity: string; type: string; text: string };
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function verifyChain(
  records: AuditRecordView[],
): Promise<{ ok: boolean; brokenAt: number | null }> {
  let prev = "0".repeat(64);
  for (const [i, r] of records.entries()) {
    if (r.seq !== i || r.prevHash !== prev) return { ok: false, brokenAt: i };
    if ((await sha256Hex(`${prev}\n${canonicalJson(r.event)}`)) !== r.hash)
      return { ok: false, brokenAt: i };
    prev = r.hash;
  }
  return { ok: true, brokenAt: null };
}
