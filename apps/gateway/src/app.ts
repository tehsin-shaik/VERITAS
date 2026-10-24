import { createHash, timingSafeEqual } from "node:crypto";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import type {
  AiAnswer,
  IncidentReport,
  IncidentSummary,
  OperatorView,
  ServerMessage,
} from "@edr/protocol";
import { CommandParams, CommandType } from "@edr/protocol";
import { auditToCsv, auditToJson } from "@edr/core";
import { z } from "zod";
import { AiAdvisor, AnswerSchema, buildReport, chatPrompt, ruleAnswer } from "./ai/index.js";
import { PRESETS, presetScenario } from "./presets.js";
import { MissionSession, type SessionOptions } from "./session.js";
import { ACCOUNTS, Sessions } from "./signing/accounts.js";
import { IncidentStore } from "./store/db.js";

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
const ChatBody = z.object({ question: z.string().trim().min(1).max(500) });

const LoginBody = z.object({ operatorId: z.string(), accessCode: z.string().max(200).optional() });

/** Failed access-code logins allowed per minute across all clients before login answers 429. */
const MAX_FAILED_LOGINS_PER_MIN = 20;

const digest = (s: string) => createHash("sha256").update(s).digest();
const sameSecret = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

function hostOf(origin: string): string | null {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}

export interface AppOptions {
  logger?: boolean;
  /** Defaults to the provider configured by EDR_AI_* variables, or rules only. */
  ai?: AiAdvisor;
  /** SQLite file for closed incidents; in-memory by default. */
  dbPath?: string;
  tokenTtlMs?: number;
  /** Browser origins (e.g. a separately hosted UI) allowed to call the API and open the event stream. */
  allowedOrigins?: readonly string[];
  /** Shared code every login must present. Unset means the dev accounts sign in without one. */
  accessCode?: string;
  /** Fly this drone on PX4 SITL in every mission; the link is re-anchored to its pad each time. */
  autopilot?: SessionOptions["autopilot"] & {
    useHome?(home: { x: number; y: number; z: number }): void;
  };
}

export function buildApp(options: AppOptions = {}) {
  const app = Fastify({ logger: options.logger ?? false });
  const advisor = options.ai ?? AiAdvisor.fromEnv();
  const sessions = new Sessions(options.tokenTtlMs);
  const clients = new Set<{ send(data: string): void }>();
  const store = new IncidentStore(options.dbPath);
  const reports = new Map<string, Promise<IncidentReport>>();
  const allowedOrigins = new Set(options.allowedOrigins ?? []);
  const accessCode = options.accessCode ?? "";
  let failedLogins: number[] = [];
  let current: MissionSession | null = null;

  const broadcast = (msg: ServerMessage) => {
    const data = JSON.stringify(msg);
    for (const c of clients) c.send(data);
  };

  const close = (s: MissionSession) => {
    const r = s.engine.result();
    const unit = s.snapshot().drones.find((d) => d.id === r.assignedDroneId);
    const sec = r.security;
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
      unitId: r.assignedDroneId,
      finalTrust: unit ? Math.round(unit.trust) : null,
      batteryPct: unit ? Math.round(unit.batteryPct) : null,
      attacksStopped:
        (sec.detections.length ? 1 : 0) +
        sec.commandsRejected +
        (sec.telemetryRejected ? 1 : 0) +
        (sec.heartbeatsRejected ? 1 : 0) +
        sec.swarmQuarantines +
        (sec.accusationsRejected ? 1 : 0),
      waterUsedL: r.waterUsedL,
      adviceSource: s.advice?.source ?? null,
    };
    store.save(summary, s.engine.audit.records);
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

  /** CORS for a UI served from another origin, limited to the allowed list. */
  app.addHook("onRequest", async (req, reply) => {
    const origin = req.headers.origin;
    if (!origin || !allowedOrigins.has(origin)) return;
    void reply.header("access-control-allow-origin", origin).header("vary", "origin");
    if (req.method === "OPTIONS") {
      return reply
        .code(204)
        .header("access-control-allow-methods", "GET, POST, OPTIONS")
        .header("access-control-allow-headers", "authorization, content-type")
        .header("access-control-max-age", "600")
        .send();
    }
  });

  app.register(websocket);
  app.register(
    async (api) => {
      api.get("/health", async () => ({ ok: true, mission: current?.runId ?? null }));
      api.get("/accounts", async () => ACCOUNTS);
      api.get("/presets", async () =>
        PRESETS.map(({ id, title, summary, attacks }) => ({ id, title, summary, attacks })),
      );

      api.get("/auth/config", async () => ({ accessCodeRequired: accessCode !== "" }));

      api.post("/auth/login", async (req, reply) => {
        const body = LoginBody.safeParse(req.body);
        if (!body.success) return reply.code(401).send({ error: "unknown account" });
        if (accessCode) {
          const now = Date.now();
          failedLogins = failedLogins.filter((t) => now - t < 60_000);
          if (failedLogins.length >= MAX_FAILED_LOGINS_PER_MIN) {
            return reply.code(429).send({ error: "too many failed logins; try again in a minute" });
          }
          if (!sameSecret(body.data.accessCode ?? "", accessCode)) {
            failedLogins.push(now);
            return reply.code(401).send({ error: "access code required" });
          }
        }
        const res = sessions.login(body.data.operatorId);
        return res ?? reply.code(401).send({ error: "unknown account" });
      });

      api.post("/auth/logout", async (req, reply) =>
        sessions.logout(req.headers.authorization)
          ? { ok: true }
          : reply.code(401).send({ error: "login required" }),
      );

      api.post("/events/ticket", async (req, reply) => {
        const op = operatorOf(req, reply);
        return op ? { ticket: sessions.ticket(op) } : reply;
      });

      api.post("/missions", async (req, reply) => {
        const op = operatorOf(req, reply);
        if (!op) return reply;
        if (op.role === "VIEWER")
          return reply.code(403).send({ error: "viewers cannot start missions" });
        const body = StartBody.safeParse(req.body);
        const preset = body.success ? PRESETS.find((p) => p.id === body.data.presetId) : undefined;
        if (!body.success || !preset) return reply.code(400).send({ error: "unknown preset" });
        current?.dispose();
        const ap = options.autopilot;
        if (ap) {
          const drone = presetScenario(preset).drones.find((d) => d.id === ap.droneId);
          if (!drone)
            return reply.code(400).send({ error: `${ap.droneId} is not in this scenario` });
          ap.useHome?.(drone.home);
        }
        current = new MissionSession(preset, broadcast, close, {
          autopilot: ap,
          speed: body.data.speed,
          handsFree: body.data.handsFree,
          defenses: body.data.defenses,
          advisor,
        });
        broadcast({ type: "hello", snapshot: current.snapshot(), events: [], advice: null });
        current.start();
        return current.snapshot();
      });

      api.get("/missions/current", async (req, reply) =>
        operatorOf(req, reply)
          ? { snapshot: current?.snapshot() ?? null, events: current?.events ?? [] }
          : reply,
      );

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

      api.get("/ai/status", async (req, reply) =>
        operatorOf(req, reply)
          ? {
              configured: advisor.configured,
              model: advisor.provider?.model ?? null,
              timeoutMs: advisor.timeoutMs,
            }
          : reply,
      );

      api.get("/system/status", async (req, reply) => {
        if (!operatorOf(req, reply)) return reply;
        const ap = options.autopilot;
        return {
          ai: {
            configured: advisor.configured,
            model: advisor.provider?.model ?? null,
            endpoint: advisor.provider?.endpoint ?? null,
            keyConfigured: advisor.provider?.keyConfigured ?? false,
            timeoutMs: advisor.timeoutMs,
            lastCall: advisor.lastCall,
          },
          px4: ap ? { droneId: ap.droneId, ...ap.link.status() } : null,
          eventClients: clients.size,
        };
      });

      api.post("/ai/analyze", async (req, reply) => {
        const op = operatorOf(req, reply);
        const s = op && live(reply);
        if (!op || !s) return reply;
        if (op.role === "VIEWER")
          return reply.code(403).send({ error: "viewers cannot run analysis" });
        const advice = await s.requestAdvice();
        return advice ?? reply.code(409).send({ error: "analysis already running" });
      });

      api.post("/ai/chat", async (req, reply) => {
        const op = operatorOf(req, reply);
        if (!op) return reply;
        const body = ChatBody.safeParse(req.body);
        if (!body.success)
          return reply.code(400).send({ error: "question must be 1-500 characters" });
        const engine = current?.engine ?? null;
        const question = body.data.question;
        const { meta, value } = await advisor.ask(AnswerSchema, chatPrompt(engine, question), () =>
          ruleAnswer(engine),
        );
        return {
          ...meta,
          question,
          answer: value.answer,
          citedEventSeqs: value.citedEventSeqs,
        } satisfies AiAnswer;
      });

      api.get<{ Params: { id: string } }>("/incidents/:id/report", async (req, reply) => {
        if (!operatorOf(req, reply)) return reply;
        const id = req.params.id;
        const summary = store.summary(id);
        if (!summary) return reply.code(404).send({ error: "unknown incident" });
        const saved = store.report(id);
        if (saved) return saved;
        let pending = reports.get(id);
        if (!pending) {
          pending = buildReport(
            advisor,
            summary,
            store.records(id).map((r) => r.event),
          ).then((r) => {
            store.saveReport(id, r);
            return r;
          });
          pending.finally(() => reports.delete(id)).catch(() => undefined);
          reports.set(id, pending);
        }
        return pending;
      });

      api.get("/incidents", async (req, reply) => (operatorOf(req, reply) ? store.list() : reply));

      api.get<{ Params: { id: string }; Querystring: { fmt?: string } }>(
        "/incidents/:id/export",
        async (req, reply) => {
          if (!operatorOf(req, reply)) return reply;
          const id = req.params.id;
          const records =
            id === "current" || id === current?.runId
              ? current?.engine.audit.records
              : store.summary(id)
                ? store.records(id)
                : undefined;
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

      api.get<{ Querystring: { ticket?: string } }>(
        "/events",
        {
          websocket: true,
          preValidation: async (req, reply) => {
            const origin = req.headers.origin;
            if (origin) {
              const host = hostOf(origin);
              if (host !== req.headers.host && !allowedOrigins.has(origin)) {
                return reply.code(403).send({ error: "origin not allowed" });
              }
            }
            if (!sessions.redeem(req.query.ticket)) {
              return reply.code(401).send({ error: "valid event ticket required" });
            }
          },
        },
        (socket) => {
          clients.add(socket);
          socket.send(
            JSON.stringify({
              type: "hello",
              snapshot: current?.snapshot() ?? null,
              events: current?.events ?? [],
              advice: current?.advice ?? null,
            } satisfies ServerMessage),
          );
          socket.on("close", () => clients.delete(socket));
        },
      );
    },
    { prefix: "/api" },
  );

  app.addHook("onClose", async () => {
    current?.dispose();
    store.close();
  });
  return app;
}
