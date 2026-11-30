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
import { ClapperIcon, PlayIcon, TAB_ICONS, UserIcon } from "./components/icons.js";
import { DEMO, DEMO_BUILD, demo } from "./lib/demo.js";
import { Intro, type IntroPhase } from "./components/Intro.js";
import { INTRO_PRESET } from "./lib/intro.js";
import type { CameraMode } from "./twin/Twin.js";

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
  /** The guided intro plays once per browser, and again from the header. */
  const [intro, setIntro] = useState(
    () => typeof localStorage !== "undefined" && localStorage.getItem("edr.intro") !== "seen",
  );
  const [introRun, setIntroRun] = useState(0);
  const [introPhase, setIntroPhase] = useState<IntroPhase | null>(null);
  const [introCam, setIntroCam] = useState<CameraMode | undefined>(undefined);
  const openIntro = () => {
    setTab("Command");
    setPresetId(INTRO_PRESET);
    setTracked(null);
    setIntroRun((n) => n + 1);
    setIntro(true);
  };
  const closeIntro = () => {
    localStorage.setItem("edr.intro", "seen");
    setIntro(false);
    setIntroPhase(null);
    setIntroCam(undefined);
    if (DEMO) demo.setSpeed(speed);
  };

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
  const fleet = s ?? preview;
  const ready = fleet
    ? fleet.drones.filter((x) => x.status === "READY" || x.status === "ASSIGNED").length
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
    <div className={`app ${intro && introPhase ? `intro-on intro-on-${introPhase}` : ""}`}>
      {intro && (
        <Intro
          key={introRun}
          store={store}
          onRun={async () => {
            setTracked(null);
            await api.start(INTRO_PRESET, DEMO ? 1 : 2, false);
          }}
          onApprove={() => api.approve()}
          setSpeed={DEMO ? (x) => demo.setSpeed(x) : null}
          onPhase={(p, cam) => {
            setIntroPhase(p);
            setIntroCam(cam);
          }}
          onClose={closeIntro}
        />
      )}
      <header className="topbar">
        <div className="brand">
          <Logo />
          <div>
            <strong>VERITAS</strong>
            <span>Cyber-resilient emergency drone response</span>
          </div>
        </div>
        <div className="status-strip">
          <Status
            tone={!DEMO && !store.connected ? "crit" : "warn"}
            k=""
            v={!DEMO && !store.connected ? "Gateway offline" : px4 ? "PX4 SITL" : "Simulation"}
            title={
              DEMO
                ? "Recorded demo: real scenario runs with rule-based advice, replayed in your browser. It waits for your approval; commands, Ask and the AI model need the live gateway."
                : "Live gateway · simulated drones, or PX4 SITL when the bridge is attached. No real hardware."
            }
          />
          {fleet && (
            <Status
              tone={ready >= 2 ? "ok" : "warn"}
              k=""
              v={`Fleet ${ready}/${fleet.drones.length} ready`}
            />
          )}
          {d && (
            <Status
              tone={d.trust >= 80 ? "ok" : d.trust >= 70 ? "warn" : "crit"}
              k=""
              v={`Trust ${Math.round(d.trust)}`}
              title={`${d.id} telemetry trust (0-100)`}
            />
          )}
          {ai && (
            <Status
              tone={ai.configured ? "ok" : "muted"}
              k=""
              v={
                ai.configured
                  ? `AI ${(ai.model ?? "model").replace(/^openai\//, "").toUpperCase()} ready`
                  : "Rule-based advisor"
              }
              title={
                ai.configured
                  ? "LLM advisor: explains and suggests, never actuates"
                  : "No AI model configured; advice comes from deterministic rules"
              }
            />
          )}
        </div>
        <label className="operator">
          <UserIcon />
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
        {DEMO_BUILD && (
          <a
            className="icon-btn"
            href={DEMO ? "#live" : "#"}
            title={
              DEMO
                ? "Recorded demo. Click to connect to the live gateway (access code needed)"
                : "Back to the recorded demo"
            }
            onClick={(e) => {
              e.preventDefault();
              location.hash = DEMO ? "live" : "";
              location.reload();
            }}
          >
            <ClapperIcon />
          </a>
        )}
        <button className="ghost-btn" title="Play the guided intro" onClick={openIntro}>
          Intro
        </button>
        <span className="clock">T+{fmtT(s?.t ?? 0)}</span>
        {!DEMO && s && !s.terminal && (
          <button className="danger-outline" onClick={abort} disabled={operator?.role === "VIEWER"}>
            Abort / recall
          </button>
        )}
        <button
          className="primary start-btn"
          onClick={start}
          disabled={operator?.role === "VIEWER"}
        >
          <PlayIcon />
          {s && !s.terminal ? "Restart" : "Start scenario"}
        </button>
      </header>

      <nav className="tabs">
        {TABS.map((t) => (
          <button key={t} className={t === tab ? "active" : ""} onClick={() => setTab(t)}>
            {TAB_ICONS[t]}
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
          <label className="check toggle-box">
            <input
              type="checkbox"
              checked={handsFree}
              onChange={(e) => setHandsFree(e.target.checked)}
            />{" "}
            Hands-free
          </label>
        </div>
      </nav>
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
            camera={intro ? introCam : undefined}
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
