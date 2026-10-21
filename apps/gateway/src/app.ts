import websocket from "@fastify/websocket";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import type { IncidentSummary, OperatorView, ServerMessage } from "@edr/protocol";
import { CommandParams, CommandType } from "@edr/protocol";
import { auditToCsv, auditToJson, type AuditRecord } from "@edr/core";
import { z } from "zod";
import { PRESETS } from "./presets.js";
import { MissionSession } from "./session.js";
import { ACCOUNTS, Sessions } from "./signing/accounts.js";

interface Archived {
  summary: IncidentSummary;
  records: readonly AuditRecord[];
}

const StartBody = z.object({
  presetId: z.string(),
  speed: z.number().min(0.25).max(8).optional(),
  handsFree: z.boolean().optional(),
  defenses: z.boolean().optional(),
});
const CommandBody = z.object({
  type: CommandType,
  params: CommandParams.default({}),
  droneId: z.string().optional(),
});

export function buildApp(options: { logger?: boolean } = {}) {
  const app = Fastify({ logger: options.logger ?? false });
  const sessions = new Sessions();
  const clients = new Set<{ send(data: string): void }>();
  const archive = new Map<string, Archived>();
  let current: MissionSession | null = null;

  const broadcast = (msg: ServerMessage) => {
    const data = JSON.stringify(msg);
    for (const c of clients) c.send(data);
  };

  const close = (s: MissionSession) => {
    const r = s.engine.result();
    const summary: IncidentSummary = {
      runId: s.runId,
      presetId: s.preset.id,
      title: s.preset.title,
      incidentId: s.engine.scenario.incident.id,
      outcome: r.outcome,
      closedAtS: r.closedAtS,
      responseTimeS: r.responseTimeS,
      events: r.events.length,
      auditHead: r.auditHead,
    };
    archive.set(s.runId, { summary, records: s.engine.audit.records });
    broadcast({ type: "closed", incident: summary });
  };

  const operatorOf = (req: FastifyRequest, reply: FastifyReply): OperatorView | null => {
    const op = sessions.resolve(req.headers.authorization);
    if (!op) void reply.code(401).send({ error: "login required" });
    return op;
  };
  const live = (reply: FastifyReply): MissionSession | null => {
    if (current && !current.engine.machine.terminal) return current;
    void reply.code(409).send({ error: "no active mission" });
    return null;
  };
  const lastVerdict = (s: MissionSession) =>
    [...s.events]
      .reverse()
      .find((e) => e.type === "COMMAND_ACCEPTED" || e.type === "COMMAND_REJECTED");

  app.register(websocket);
  app.register(
    async (api) => {
      api.get("/health", async () => ({ ok: true, mission: current?.runId ?? null }));
      api.get("/accounts", async () => ACCOUNTS);
      api.get("/presets", async () =>
        PRESETS.map(({ id, title, summary, attacks }) => ({ id, title, summary, attacks })),
      );

      api.post("/auth/login", async (req, reply) => {
        const body = z.object({ operatorId: z.string() }).safeParse(req.body);
        const res = body.success ? sessions.login(body.data.operatorId) : null;
        return res ?? reply.code(401).send({ error: "unknown account" });
      });

      api.post("/missions", async (req, reply) => {
        const op = operatorOf(req, reply);
        if (!op) return reply;
        if (op.role === "VIEWER")
          return reply.code(403).send({ error: "viewers cannot start missions" });
        const body = StartBody.safeParse(req.body);
        const preset = body.success ? PRESETS.find((p) => p.id === body.data.presetId) : undefined;
        if (!body.success || !preset) return reply.code(400).send({ error: "unknown preset" });
        current?.stop();
        current = new MissionSession(preset, broadcast, close, {
          speed: body.data.speed,
          handsFree: body.data.handsFree,
          defenses: body.data.defenses,
        });
        broadcast({ type: "hello", snapshot: current.snapshot(), events: [] });
        current.start();
        return current.snapshot();
      });

      api.get("/missions/current", async () => ({
        snapshot: current?.snapshot() ?? null,
        events: current?.events ?? [],
      }));

      api.post("/missions/current/approve", async (req, reply) => {
        const op = operatorOf(req, reply);
        const s = op && live(reply);
        if (!op || !s) return reply;
        const approved = s.engine.approve(op);
        s.flush();
        return { approved, verdict: lastVerdict(s) ?? null };
      });

      api.post("/missions/current/abort", async (req, reply) => {
        const op = operatorOf(req, reply);
        const s = op && live(reply);
        if (!op || !s) return reply;
        if (op.role === "VIEWER") return reply.code(403).send({ error: "viewers cannot abort" });
        if (s.engine.machine.terminal)
          return reply.code(409).send({ error: "mission already closed" });
        s.engine.abort(`aborted and recalled by ${op.id}`);
        s.flush();
        return { ok: true };
      });

      api.post("/commands", async (req, reply) => {
        const op = operatorOf(req, reply);
        const s = op && live(reply);
        if (!op || !s) return reply;
        const body = CommandBody.safeParse(req.body);
        if (!body.success) return reply.code(400).send({ error: "invalid command" });
        const target = body.data.droneId ?? s.engine.assignedId;
        if (!target) return reply.code(409).send({ error: "no drone to command" });
        const envelope = s.engine.issueCommand(op, body.data.type, body.data.params, target);
        const v = s.engine.submitCommand(envelope);
        if (v.accepted && body.data.type === "RTB" && target === s.engine.assignedId) {
          s.engine.abort(`${target} recalled by ${op.id}`);
        }
        s.flush();
        return { accepted: v.accepted, reason: v.accepted ? null : v.reason, checks: v.checks };
      });

      api.post<{ Params: { id: string } }>("/drones/:id/quarantine", async (req, reply) => {
        const op = operatorOf(req, reply);
        const s = op && live(reply);
        if (!op || !s) return reply;
        if (op.role !== "INCIDENT_COMMANDER")
          return reply.code(403).send({ error: "incident commander only" });
        const ok = s.engine.quarantineDrone(req.params.id, op);
        s.flush();
        return ok
          ? { ok }
          : reply.code(404).send({ error: "unknown or already quarantined drone" });
      });

      api.get("/incidents", async () => [...archive.values()].map((a) => a.summary).reverse());

      api.get<{ Params: { id: string }; Querystring: { fmt?: string } }>(
        "/incidents/:id/export",
        async (req, reply) => {
          const id = req.params.id;
          const records =
            id === "current" || id === current?.runId
              ? current?.engine.audit.records
              : archive.get(id)?.records;
          if (!records) return reply.code(404).send({ error: "unknown incident" });
          const name = id === "current" ? (current?.runId ?? id) : id;
          if (req.query.fmt === "csv") {
            return reply
              .type("text/csv")
              .header("content-disposition", `attachment; filename="${name}-audit.csv"`)
              .send(auditToCsv(records));
          }
          return reply
            .type("application/json")
            .header("content-disposition", `attachment; filename="${name}-audit.json"`)
            .send(auditToJson(records));
        },
      );

      api.get("/events", { websocket: true }, (socket) => {
        clients.add(socket);
        socket.send(
          JSON.stringify({
            type: "hello",
            snapshot: current?.snapshot() ?? null,
            events: current?.events ?? [],
          } satisfies ServerMessage),
        );
        socket.on("close", () => clients.delete(socket));
      });
    },
    { prefix: "/api" },
  );

  app.addHook("onClose", async () => current?.stop());
  return app;
}
