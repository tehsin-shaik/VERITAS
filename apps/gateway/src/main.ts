import { buildApp } from "./app.js";
import { assertSafeBind } from "./bind.js";

const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? "127.0.0.1";
assertSafeBind(host, process.env.EDR_ALLOW_REMOTE === "1");
const app = buildApp({
  logger: true,
  dbPath: process.env.EDR_DB_PATH ?? "data/edr.sqlite",
  allowedOrigins: (process.env.EDR_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean),
});
await app.listen({ port, host });
