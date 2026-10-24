import { useState, type FormEvent } from "react";
import { Logo } from "./ui.js";
import { DEMO_BUILD } from "../lib/demo.js";

/** Shown when a hosted gateway requires its shared access code before any account can sign in. */
export function AccessGate(props: { onCode(code: string): Promise<void> }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await props.onCode(code.trim());
    } catch (err) {
      const msg = (err as Error).message;
      setError(msg === "access code required" ? "That access code is not right." : msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="gate">
      <form className="gate-card" onSubmit={(e) => void submit(e)}>
        <div className="brand">
          <Logo />
          <div>
            <strong>Emergency Drone Response</strong>
            <span>Detect · verify · respond</span>
          </div>
        </div>
        <label className="gate-label" htmlFor="access-code">
          Access code
        </label>
        <input
          id="access-code"
          type="password"
          autoComplete="current-password"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoFocus
        />
        {error && <p className="gate-error">{error}</p>}
        <button className="primary" type="submit" disabled={busy || !code.trim()}>
          {busy ? "Checking…" : "Enter"}
        </button>
        <p className="gate-note">This gateway is shared; ask its owner for the code.</p>
        {DEMO_BUILD && (
          <a
            className="gate-note"
            href="#"
            onClick={(e) => {
              e.preventDefault();
              location.hash = "";
              location.reload();
            }}
          >
            Back to the recorded demo
          </a>
        )}
      </form>
    </div>
  );
}
