import { buildApp } from "./app.js";
import { MavlinkAutopilot } from "@edr/px4-bridge";
import { assertSafeBind } from "./bind.js";

const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? "127.0.0.1";
const accessCode = process.env.EDR_ACCESS_CODE?.trim() ?? "";
assertSafeBind(host, process.env.EDR_ALLOW_REMOTE === "1", accessCode);
// EDR_PX4_DRONE=ER-02 flies that drone on a PX4 SITL vehicle listening on localhost.
const px4Drone = process.env.EDR_PX4_DRONE;
let autopilot;
if (px4Drone) {
  const link = new MavlinkAutopilot({});
  await link.start();
  autopilot = {
    droneId: px4Drone,
    link,
    useHome: (h: { x: number; y: number; z: number }) => link.setHome(h),
  };
}
const app = buildApp({
  ...(autopilot ? { autopilot } : {}),
  logger: true,
  dbPath: process.env.EDR_DB_PATH ?? "data/edr.sqlite",
  accessCode,
  allowedOrigins: (process.env.EDR_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean),
});
await app.listen({ port, host });
