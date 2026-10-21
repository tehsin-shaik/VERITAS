import { useState } from "react";
import type { AiAdvice, AiAnswer, AiMeta } from "@edr/protocol";
import { api } from "../lib/api.js";
import { Badge, Meter } from "./ui.js";

const REASON: Record<string, string> = {
  NOT_CONFIGURED: "no model configured",
  TIMEOUT: "model timed out",
  PROVIDER_ERROR: "model unreachable",
  RATE_LIMITED: "model rate-limited",
  INVALID_OUTPUT: "model output rejected",
};

/** Where advisory text came from. Rule-based output is never presented as a live model. */
export function SourceBadge(props: { meta: AiMeta }) {
  const m = props.meta;
  return m.source === "LIVE" ? (
    <Badge tone="info">
      AI · {m.model} · {m.latencyMs} ms
    </Badge>
  ) : (
    <Badge tone="muted">Rules · {REASON[m.reason ?? ""] ?? "fallback"}</Badge>
  );
}

export function AdviceBlock(props: { advice: AiAdvice }) {
  const a = props.advice;
  const s = a.suggestedCommand;
  return (
    <div className="advice">
      <div className="advice-head">
        <SourceBadge meta={a} />
        <span className="muted small">
          T+{a.t.toFixed(1)} s · hazard {a.hazard.toLowerCase()}
        </span>
      </div>
      <p>{a.summary}</p>
      {a.confidence === null ? (
        <p className="muted small">Rule-based output: no confidence is claimed.</p>
      ) : (
        <div className="advice-conf">
          <span className="small">Model confidence {Math.round(a.confidence * 100)}%</span>
          <Meter value={a.confidence * 100} tone="info" />
        </div>
      )}
      <ul className="advice-why">
        {a.rationale.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
      {s && (
        <p className={`small ${a.policy.ok ? "" : "crit"}`}>
          Suggests {s.type}
          {Object.keys(s.params).length ? ` ${JSON.stringify(s.params)}` : ""} ·{" "}
          {a.policy.ok ? "passes safety policy" : `blocked by policy: ${a.policy.reason}`}
          {!a.matchesPlan && " · differs from the plan; approval runs the plan below"}
        </p>
      )}
    </div>
  );
}

export function AskPanel(props: { enabled: boolean }) {
  const [question, setQuestion] = useState("");
  const [answers, setAnswers] = useState<AiAnswer[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    const q = question.trim();
    if (!q) return;
    setBusy(true);
    setError(null);
    try {
      const a = await api.ask(q);
      setAnswers((prev) => [a, ...prev].slice(0, 5));
      setQuestion("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="ask">
      <form
        className="ask-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <input
          aria-label="Question for the advisor"
          placeholder="e.g. Why is GNSS excluded?"
          maxLength={500}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          disabled={!props.enabled || busy}
        />
        <button className="ghost" disabled={!props.enabled || busy || !question.trim()}>
          {busy ? "Asking…" : "Ask"}
        </button>
      </form>
      {error && <p className="error">{error}</p>}
      {answers.map((a, i) => (
        <div key={`${i}-${a.question}`} className="answer">
          <p className="small muted">
            <SourceBadge meta={a} /> {a.question}
          </p>
          <p>{a.answer}</p>
          {a.citedEventSeqs.length > 0 && (
            <p className="muted small">Cites events #{a.citedEventSeqs.join(", #")}</p>
          )}
        </div>
      ))}
    </div>
  );
}
