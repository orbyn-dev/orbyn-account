import type { DeviceActions } from "../../core/account/deviceActions";
import { useEffect, useRef, useState } from "react";
import { ApiFailure } from "../../core/account/errors";
import { useAuth } from "../../state/account";
import { Button } from "../../ui/primitives/controls";

/** Engine confirms account access after code verification; the link opens Devices in a trusted browser for peer verification. */
export function EmailApproval({ actions }: { actions: DeviceActions }) {
  const statusOnly = actions.code === "status_only";
  const canCode = actions.code !== "unavailable";
  const { services, session } = useAuth()!;
  const [sent, setSent] = useState<"code" | "link" | null>(null);
  const [reference, setReference] = useState<{ value: string; expiresAt: number }>();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const errorLine = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (error) errorLine.current?.focus(); }, [error]);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!reference) return;
    const expire = () => {
      if (Date.now() >= reference.expiresAt) setReference(undefined);
    };
    const timer = window.setTimeout(() => setReference(undefined), reference.expiresAt - Date.now());
    window.addEventListener("pageshow", expire);
    document.addEventListener("visibilitychange", expire);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pageshow", expire);
      document.removeEventListener("visibilitychange", expire);
    };
  }, [reference]);
  useEffect(() => {
    if (seconds <= 0) return;
    const timer = window.setTimeout(() => setSeconds(seconds - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [seconds]);

  async function submit(action: "link" | "code" | "verify") {
    if ((action === "link" ? !actions.link : !canCode) || request.current || services.tokens.getSession() !== session) return;
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && services.tokens.getSession() === session;
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      if (action === "verify") {
        // Some servers only report email status. Even a lost response can follow a committed approval.
        let failure: unknown;
        try {
          await services.api.verifyApprovalEmail(code, controller.signal);
        } catch (error) {
          failure = error;
        }
        if (!current() || !session) return;
        const result = await services.api.currentDevice(controller.signal);
        if (!current()) return;
        if (result?.device?.current === true && result.device.id === session.deviceId && result.device.state === "trusted") {
          await services.tokens.update({ deviceState: "trusted" });
          return;
        }
        if (failure) throw failure;
        setError("Still waiting for approval. This server may require confirmation from another signed-in device.");
      } else {
        setReference(undefined);
        const expiresAt = Date.now() + 15 * 60_000;
        const nextReference = await services.api.sendApprovalEmail(action, controller.signal);
        if (!current()) return;
        if (nextReference && Date.now() < expiresAt) setReference({ value: nextReference, expiresAt });
        setSent(action);
        setSeconds(60);
      }
      setCode("");
    } catch (failure) {
      if (!current()) return;
      if (failure instanceof ApiFailure && failure.status === 429) {
        setSeconds(failure.retryAfter ?? 60);
        setError("Too many attempts. Try again later.");
      } else if (failure instanceof ApiFailure && failure.status === 400 && failure.code === "invalid_email_code") {
        setError("This code is incorrect or expired. Check the latest email or request a new code.");
      } else if (failure instanceof ApiFailure && failure.status === 410) {
        setError("This code expired. Request a new code and use the latest email.");
      } else {
        setError(action === "verify" ? "Couldn’t verify the code. Check the eight digits or request a new code." : "Couldn’t send the email. Try again.");
      }
    } finally {
      request.current = null;
      if (current()) setBusy(false);
    }
  }

  return (
    <section aria-label="Email approval" className="card">
      <h2>{sent ? "Check your email" : statusOnly ? "Check account status" : "Email options"}</h2>
      {canCode && <p className="t3">{statusOnly ? "This code only checks account status. It cannot approve this device." : "After you enter the code, we’ll check whether this device has account access. Email cannot unlock encrypted data."}</p>}
      {canCode && <Button tone="primary" disabled={busy || seconds > 0} onClick={() => void submit("code")}>Email an 8-digit code</Button>}
      {actions.link && <Button disabled={busy || seconds > 0} onClick={() => void submit("link")}>Email a link to Devices</Button>}
      {seconds > 0 && <p className="t3">Request another email in {seconds}s.</p>}
      {actions.link && sent === "link" && <p role="status">Open the email link in the trusted browser profile you used to sign up. Opening the link alone grants no access. Review the requested device before approving.</p>}
      {canCode && sent === "code" && (
        <form className="form" onSubmit={(event) => { event.preventDefault(); if (code.length === 8) void submit("verify"); }}>
          <div className="field">
            <label htmlFor="email-approval-code">8-digit email code</label>
            <input id="email-approval-code" className="input mono-input" autoComplete="one-time-code" inputMode="numeric" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 8))} />
          </div>
          <p className="t3">Enter the eight digits sent to {session?.email}. The code expires in 10 minutes.</p>
          <Button type="submit" tone="primary" disabled={busy || code.length !== 8}>{statusOnly ? "Check account status" : "Verify and approve"}</Button>
        </form>
      )}
      {reference && (sent === "link" ? actions.link : canCode) && (
        <p className="t3" role="status">If the email doesn’t arrive, share this reference with Orbyn Support only. Never share your code or email link. <code style={{ overflowWrap: "anywhere" }}>{reference.value}</code></p>
      )}
      {error && <p role="alert" className="err" tabIndex={-1} ref={errorLine}>{error}</p>}
    </section>
  );
}
