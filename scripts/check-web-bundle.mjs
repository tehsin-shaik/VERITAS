import { fileURLToPath } from "node:url";
// Fails if the built web bundle contains anything that looks like signing key material
// or server-only signing code. Run after `pnpm --filter @edr/web build`.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const dist = fileURLToPath(new URL("../apps/web/dist/", import.meta.url));
const FORBIDDEN = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "PEM private key"],
  [/\bprivateKey\b/, "private key reference"],
  [/\bcreatePrivateKey\b|\bgenerateKeyPairSync\b/, "Node key generation"],
  [/\bderiveKeyPair\b|\bKeyRing\b|\bsignCommand\b/, "server-side signing code"],
  [/302e020100300506032b657004220420/i, "PKCS#8 Ed25519 private key prefix"],
];

const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(js|css|html|map|json)$/.test(name)) files.push(p);
  }
};
try {
  walk(dist);
} catch {
  console.error(`No build found at ${dist}. Run the web build first.`);
  process.exit(2);
}

const hits = [];
for (const f of files) {
  const text = readFileSync(f, "utf8");
  for (const [re, label] of FORBIDDEN) if (re.test(text)) hits.push(`${f}: ${label}`);
}
if (hits.length) {
  console.error(`Key material check failed:\n${hits.join("\n")}`);
  process.exit(1);
}
console.log(`Key material check passed: ${files.length} files in apps/web/dist`);
