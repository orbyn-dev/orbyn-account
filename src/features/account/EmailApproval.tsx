import { useEffect, useRef, useState } from "react";
import { ApiFailure } from "../../core/account/errors";
import { useAuth } from "../../state/account";

/** Email can show limited status or point a trusted browser to a request. It never grants trust. */
export function EmailApproval() {
  const { services, session } = useAuth()!;
  const [sent, setSent] = useState<"code" | "link" | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const [summary, setSummary] = useState<{ email: string; trusted_devices: number } | null>(null);
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (seconds <= 0) return;
    const timer = window.setTimeout(() => setSeconds(seconds - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [seconds]);

  async function submit(action: "link" | "code" | "verify") {
    if (request.current || services.tokens.getSession() !== session) return;
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && services.tokens.getSession() === session;
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      if (action === "verify") {
        const result = await services.api.verifyApprovalEmail(code, controller.signal);
        if (!current()) return;
        if (!result || typeof result.email !== "string" || !Number.isSafeInteger(result.trusted_devices) || result.trusted_devices < 0) throw new Error();
        setSummary({ email: result.email, trusted_devices: result.trusted_devices });
      } else {
        await services.api.sendApprovalEmail(action, controller.signal);
        if (!current()) return;
        setSent(action);
        setSeconds(60);
      }
      setCode("");
    } catch (failure) {
      if (!current()) return;
      if (failure instanceof ApiFailure && failure.status === 429) {
        setSeconds(failure.retryAfter ?? 60);
        setError("Too many attempts. Try again later.");
      } else {
        setError(action === "verify" ? "Couldn’t verify the code. Check the eight digits or request a new code." : "Couldn’t send the email. Try again.");
      }
    } finally {
      request.current = null;
      if (current()) setBusy(false);
    }
  }

  return (
    <section aria-label="Email options" className="card">
      <h2>Email options</h2>
      <p className="t3">A link opens Devices in a trusted browser. An email code shows account status only. Neither approves this device.</p>
      <button className="btn" type="button" disabled={busy || seconds > 0} onClick={() => void submit("link")}>Email a link to Devices</button>
      {!summary && <button className="ghost" type="button" disabled={busy || seconds > 0} onClick={() => void submit("code")}>Email an 8-digit code</button>}
      {seconds > 0 && <p className="t3">Request another email in {seconds}s.</p>}
      {sent === "link" && <p role="status">Open the email link in the trusted browser profile you used to sign up. Review the requested device before approving.</p>}
      {sent === "code" && !summary && (
        <form onSubmit={(event) => { event.preventDefault(); if (code.length === 8) void submit("verify"); }}>
          <label htmlFor="email-status-code">8-digit email code</label>
          <input id="email-status-code" className="field mono-input" autoComplete="one-time-code" inputMode="numeric" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 8))} />
          <p className="t3">Expires in 10 minutes. Keep the six digits used for device approval separate.</p>
          <button className="btn" disabled={busy || code.length !== 8}>Check account status</button>
        </form>
      )}
      {error && <p role="alert" className="err">{error}</p>}
      {summary && <p role="status">Account: {summary.email} · Trusted devices: {summary.trusted_devices}. This device still needs approval.</p>}
    </section>
  );
}
