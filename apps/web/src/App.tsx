import { useEffect, useState } from "react";
import type { MissionSnapshot, OperatorView, PresetView } from "@edr/protocol";
import { useMissionStore } from "./state/store.js";
import { api } from "./lib/api.js";
import { assignedDrone } from "./lib/mission.js";
import { Logo, Status } from "./components/ui.js";
import { CommandPage } from "./pages/CommandPage.js";
import { FleetPage } from "./pages/FleetPage.js";
import { SecurityPage } from "./pages/SecurityPage.js";
import { IncidentsPage } from "./pages/IncidentsPage.js";
import { AnalyticsPage } from "./pages/AnalyticsPage.js";
import { SystemPage } from "./pages/SystemPage.js";
import { fmtT } from "./lib/mission.js";
import { AccessGate } from "./components/AccessGate.js";
import { DEMO, DEMO_BUILD, demo } from "./lib/demo.js";

const TABS = ["Command", "Incidents", "Fleet", "Security", "Analytics", "System"] as const;
type Tab = (typeof TABS)[number];

export function App() {
  const store = useMissionStore();
  const [tab, setTab] = useState<Tab>("Command");
  const [accounts, setAccounts] = useState<OperatorView[]>([]);
  const [operator, setOperator] = useState<OperatorView | null>(api.savedOperator());
  const [presets, setPresets] = useState<PresetView[]>([]);
  const [presetId, setPresetId] = useState("fire-gnss-spoof");
  const [preview, setPreview] = useState<MissionSnapshot | null>(null);
  const [speed, setSpeed] = useState(1);
  const [handsFree, setHandsFree] = useState(false);
  const [tracked, setTracked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [securitySeen, setSecuritySeen] = useState(0);
  const [ai, setAi] = useState<{ configured: boolean; model: string | null } | null>(null);

  const [needCode, setNeedCode] = useState(false);

  /** Load the accounts and sign in as the first one unless this tab already has a session. */
  const signIn = async () => {
    const list = await api.accounts();
    setAccounts(list);
    if (api.savedOperator() || !list[0]) return;
    try {
      setOperator(await api.login(list[0].id));
    } catch (e) {
      if ((e as Error).message !== "access code required") throw e;
      api.setAccessCode(null);
      setNeedCode(true);
    }
  };

  useEffect(() => {
    api
      .authConfig()
      .then(async (cfg) => {
        if (cfg.accessCodeRequired && !api.hasAccessCode()) setNeedCode(true);
        else await signIn();
      })
      .catch(() => setError("gateway unreachable"));
    api.presets().then(setPresets, () => undefined);
    const poll = () => api.aiStatus().then(setAi, () => undefined);
    void poll();
    const id = setInterval(poll, 15_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    let stale = false;
    api.preview(presetId).then(
      (p) => !stale && setPreview(p),
      () => !stale && setPreview(null),
    );
    return () => {
      stale = true;
    };
  }, [presetId]);

  const s = store.snapshot;
  const liveRunning = !DEMO && Boolean(s && !s.terminal);
  const px4 = s?.source === "PX4_SITL";
  const d = assignedDrone(s);
  const ready = s
    ? s.drones.filter((x) => x.status === "READY" || x.status === "ASSIGNED").length
    : 0;

  const alerts = store.events.filter(
    (e) => e.kind === "SECURITY" && (e.severity === "WARN" || e.severity === "CRIT"),
  );
  const securityCount = alerts.length;
  const unreadCrit =
    Boolean(s && !s.terminal) && alerts.slice(securitySeen).some((e) => e.severity === "CRIT");
  const unread = tab === "Security" ? 0 : Math.max(0, securityCount - securitySeen);
  useEffect(() => {
    if (tab === "Security") setSecuritySeen(securityCount);
  }, [tab, securityCount]);
  useEffect(() => {
    if (securityCount < securitySeen) setSecuritySeen(0);
  }, [securityCount, securitySeen]);

  const abort = async () => {
    try {
      await api.abort();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const start = async () => {
    setError(null);
    setTracked(null);
    try {
      await api.start(presetId, speed, handsFree);
      setTab("Command");
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (needCode) {
    return (
      <AccessGate
        onCode={async (code) => {
          api.setAccessCode(code);
          const list = await api.accounts();
          setAccounts(list);
          const first = api.savedOperator()?.id ?? list[0]?.id ?? "";
          try {
            setOperator(await api.login(first));
            setNeedCode(false);
          } catch (e) {
            api.setAccessCode(null);
            throw e;
          }
        }}
      />
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <Logo />
          <div>
            <strong>VERITAS</strong>
            <span>Cyber-resilient emergency drone response</span>
          </div>
        </div>
        <div className="status-strip">
          {DEMO ? (
            <Status tone="info" k="Mode" v="recorded demo" />
          ) : (
            <Status
              tone={store.connected ? "ok" : "crit"}
              k="Gateway"
              v={store.connected ? "live" : "offline"}
            />
          )}
          <Status tone="info" k="Source" v={s?.source === "PX4_SITL" ? "PX4 SITL" : "simulation"} />
          {ai && (
            <Status
              tone={ai.configured ? "info" : "muted"}
              k="Advisor"
              v={ai.configured ? (ai.model ?? "model") : "rules only"}
            />
          )}
          {s && (
            <Status
              tone={ready >= 2 ? "ok" : "warn"}
              k="Fleet"
              v={`${ready}/${s.drones.length} ready`}
            />
          )}
          {d && (
            <Status
              tone={d.trust >= 80 ? "ok" : d.trust >= 70 ? "warn" : "crit"}
              k={`${d.id} trust`}
              v={Math.round(d.trust)}
            />
          )}
        </div>
        <label className="operator">
          <select
            value={operator?.id ?? ""}
            onChange={async (e) => setOperator(await api.login(e.target.value))}
            aria-label="Signed-in operator"
            disabled={DEMO}
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
      </header>

      <nav className="tabs">
        {TABS.map((t) => (
          <button key={t} className={t === tab ? "active" : ""} onClick={() => setTab(t)}>
            {t}
            {t === "Security" && unread > 0 && (
              <span className={`tab-count ${unreadCrit ? "crit" : "warn"}`}>{unread}</span>
            )}
          </button>
        ))}
        <div className="run-controls">
          <select
            value={presetId}
            onChange={(e) => setPresetId(e.target.value)}
            aria-label="Scenario"
          >
            {presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
          <div className="seg">
            {[1, 2, 4].map((x) => (
              <button
                key={x}
                className={x === (px4 ? 1 : speed) ? "active" : ""}
                disabled={px4 || liveRunning}
                title={
                  px4
                    ? "PX4 SITL runs in real time"
                    : liveRunning
                      ? "Live speed is set when the scenario starts"
                      : undefined
                }
                onClick={() => {
                  setSpeed(x);
                  if (DEMO) demo.setSpeed(x);
                }}
              >
                ×{x}
              </button>
            ))}
          </div>
          <label className="check">
            <input
              type="checkbox"
              checked={handsFree}
              onChange={(e) => setHandsFree(e.target.checked)}
            />{" "}
            Hands-free
          </label>
          <button className="primary" onClick={start} disabled={operator?.role === "VIEWER"}>
            {s && !s.terminal ? "Restart" : "Start scenario"}
          </button>
          <button
            className="danger-outline"
            onClick={abort}
            disabled={DEMO || !s || s.terminal || operator?.role === "VIEWER"}
            title={DEMO ? "Needs the live gateway" : undefined}
          >
            Abort / recall
          </button>
          <span className="clock">T+{fmtT(s?.t ?? 0)}</span>
          {DEMO_BUILD && (
            <a
              className="mode-link"
              href={DEMO ? "#live" : "#"}
              title={
                DEMO
                  ? "Connect to the live gateway (access code needed)"
                  : "Back to the recorded demo"
              }
              onClick={(e) => {
                e.preventDefault();
                location.hash = DEMO ? "live" : "";
                location.reload();
              }}
            >
              {DEMO ? "Live" : "Demo"}
            </a>
          )}
        </div>
      </nav>
      {DEMO && (
        <div className="demo-note">
          Recorded demo: real scenario runs with rule-based advice, replayed in your browser. It
          waits for your approval; commands, Ask and the AI model need the live gateway.
        </div>
      )}
      {error && <div className="banner">{error}</div>}

      <main>
        {tab === "Command" && (
          <CommandPage
            store={store}
            operator={operator}
            tracked={tracked}
            preview={preview}
            preset={presets.find((p) => p.id === presetId)}
            onTrack={(id) => setTracked((t) => (t === id ? null : id))}
          />
        )}
        {tab === "Fleet" && <FleetPage store={store} operator={operator} />}
        {tab === "Security" && <SecurityPage store={store} />}
        {tab === "Incidents" && <IncidentsPage store={store} />}
        {tab === "Analytics" && <AnalyticsPage store={store} />}
        {tab === "System" && <SystemPage store={store} />}
      </main>
    </div>
  );
}
