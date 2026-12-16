import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiFailure } from "../../core/account/errors";
import { useAuth } from "../../state/account";
import { confirmTotp, disableTotp, enrolTotp } from "../../state/services/flows";
import { ReauthCancelled, useReauth } from "./ConfirmIdentity";
import { saveFile } from "../../lib/saveFile";
import { useUi } from "../../ui/ToastProvider";
import { PAUSED_HINT, useDeletionPaused } from "../../state/deletionNotice";
import { TOAST_BRIEF_MS } from "../../styles/tokens";
import { Dialog } from "../../ui/primitives/Dialog";
import { Button } from "../../ui/primitives/controls";
import { describeError } from "./messages";
import { QrCode } from "./QrCode";

export const groupSecret = (secret: string) => secret.replace(/\s+/g, "").replace(/(.{4})/g, "$1 ").trim();
export const digits = (value: string) => value.replace(/\D/g, "").slice(0, 6);

/** The one text file of recovery codes. */
export const recoveryFile = (codes: readonly string[]) =>
  `Orbyn recovery codes\n\nEach code works once, in place of a code from your authenticator app. Keep them somewhere safe.\n\n${codes.join("\n")}\n`;

function CodesStep({ codes, saved, onSaved }: { codes: string[]; saved: boolean; onSaved: (saved: boolean) => void }) {
  const ui = useUi();
  const [note, setNote] = useState<string | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      // Said once, as a toast, and the clipboard is left alone: the person is told to copy something else themselves.
      ui.showToast("Copied. Paste them somewhere safe, then copy something else so they don’t stay on your clipboard.", undefined, { ms: TOAST_BRIEF_MS });
    } catch {
      setNote("Couldn’t copy. Select the codes and copy them, or download them.");
    }
  };
  const download = async () => {
    try {
      setNote((await saveFile("orbyn-recovery-codes.txt", "text/plain", recoveryFile(codes))) ? "Saved." : null);
    } catch {
      setNote("Couldn’t save the file. Copy the codes instead.");
    }
  };
  return (
    <>
      <p className="t3 small">If you lose your authenticator app, each of these signs you in once. They are shown only now.</p>
      <ul className="card mono recovery-codes" aria-label="Recovery codes">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="dialog-actions" style={{ justifyContent: "flex-start", flexWrap: "wrap" }}>
        <Button onClick={() => void copy()}>Copy</Button>
        <Button onClick={() => void download()}>Download .txt</Button>
      </div>
      {note && <p className="t3 small" role="status">{note}</p>}
      <label className="small save-check">
        <input type="checkbox" className="check" checked={saved} onChange={(e) => onSaved(e.target.checked)} data-dialog-focus />
        I’ve saved these codes
      </label>
    </>
  );
}

function EnrolDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const auth = useAuth()!;
  const [enrolment, setEnrolment] = useState<{ secret: string; uri: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const [saved, setSaved] = useState(false);
  const { run, prompt } = useReauth();
  /** A validation error keeps the typed code and takes focus, following the journey rule. */
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      // Starting set-up is gated by a recent sign-in too: if the engine asks, "Confirm it’s you" comes first and the start is sent again.
      setEnrolment(await run("To turn on two-factor", () => enrolTotp(auth.services, auth.session!)));
      setStarted(true);
    } catch (e) {
      if (e instanceof ReauthCancelled) onClose();
      else {
        // The engine says it is already on: the row is out of date, so it is refreshed.
        if (e instanceof ApiFailure && e.code === "totp_already_enabled") onDone();
        setError(describeError(e));
      }
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (event?: FormEvent) => {
    event?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const done = await confirmTotp(auth.services, auth.session!, digits(code));
      setCodes(done.recovery_codes);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  if (prompt) return <>{prompt}</>;
  const step = codes ? "codes" : !started ? "intro" : "scan";
  return (
    <Dialog
      key={step}
      title={codes ? "Save your recovery codes" : !started ? "Turn on two-factor" : "Scan this with your authenticator app"}
      onClose={codes ? () => undefined : onClose}
      footer={
        codes ? (
          <Button tone="primary" disabled={!saved} onClick={onDone}>Done</Button>
        ) : !started ? (
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button tone="primary" busy={busy} disabled={busy} data-dialog-focus onClick={() => void start()}>Continue</Button>
          </>
        ) : (
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button tone="primary" busy={busy} disabled={busy || digits(code).length !== 6} onClick={() => void confirm()}>Turn on</Button>
          </>
        )
      }
    >
      {codes ? (
        <CodesStep codes={codes} saved={saved} onSaved={setSaved} />
      ) : !started ? (
        <>
          <p className="t3 small">Signing in on a new device will ask for a six-digit code from an authenticator app, as well as your password. You’ll need an app such as Google Authenticator, 1Password or Authy.</p>
          {error && <p ref={errorRef} tabIndex={-1} className="err" role="alert">{error}</p>}
        </>
      ) : (
        <form onSubmit={(e) => void confirm(e)} aria-label="Confirm two-factor">
          <div className="qr-pair">
            <QrCode value={enrolment!.uri} label="QR code for your authenticator app" />
            <div className="qr-key">
              <span className="t3 small">Or type this key into the app:</span>
              <code className="mono secret-key" aria-label="Secret key">{groupSecret(enrolment!.secret)}</code>
              <span className="t3 small">It is shown only now.</span>
            </div>
          </div>
          <div className="field">
            <label htmlFor="tf-code">Code from the app</label>
            <input id="tf-code" className="input" inputMode="numeric" autoComplete="one-time-code" maxLength={7} placeholder="123456" value={code} onChange={(e) => setCode(e.target.value)} data-dialog-focus />
          </div>
          {error && <p ref={errorRef} tabIndex={-1} className="err" role="alert">{error}</p>}
        </form>
      )}
    </Dialog>
  );
}

function DisableDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const auth = useAuth()!;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { run, prompt } = useReauth();
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      // This device's own signature is the proof: no code, so a lost authenticator can't lock anyone out of turning it off.
      // The engine allows it only after a sign-in from the last ten minutes: "Confirm it’s you" asks for the password and sends it again.
      await run("To turn off two-factor", () => disableTotp(auth.services, auth.session!));
      onDone();
    } catch (e) {
      if (e instanceof ReauthCancelled) onClose();
      else {
        if (e instanceof ApiFailure && e.code === "totp_not_enabled") onDone();
        setError(describeError(e));
      }
      setBusy(false);
    }
  };

  if (prompt) return <>{prompt}</>;
  return (
    <Dialog
      title="Turn off two-factor?"
      onClose={onClose}
      footer={
        <>
          <Button data-dialog-focus onClick={onClose}>Cancel</Button>
          <Button tone="primary" busy={busy} disabled={busy} onClick={() => void submit()}>Turn off</Button>
        </>
      }
    >
      <p className="t3 small">New devices will sign in with just your password. This device proves it’s yours, so you don’t need a code. Your recovery codes stop working.</p>
      {error && <p ref={errorRef} tabIndex={-1} className="err" role="alert">{error}</p>}
    </Dialog>
  );
}

/** Settings · Account · Two-factor: the row, and the dialogs to turn it on (QR code, then recovery codes) and off. The state is the engine's (`totp_enabled`). */
export function TwoFactorRow() {
  const paused = useDeletionPaused();
  const auth = useAuth();
  const [on, setOn] = useState<boolean | null>(null);
  const [dialog, setDialog] = useState<"on" | "off" | null>(null);
  const services = auth?.services;
  const signedIn = Boolean(auth?.session);

  /** Bumped when a dialog finishes, so the state is read from the engine again. */
  const [reads, setReads] = useState(0);

  useEffect(() => {
    if (!signedIn || !services) return;
    let live = true;
    // Not known now (offline, say): the row says so rather than guessing.
    void services.api.currentDevice().then(
      (d) => live && setOn(d.totp_enabled),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [signedIn, services, reads]);

  if (!auth?.session) return null;
  const done = () => {
    setDialog(null);
    setReads((n) => n + 1);
  };
  return (
    <>
      <div className="kv" style={{ height: "var(--sp-44)", borderTop: "var(--bw) solid var(--color-border)" }}>
          <span>Two-factor</span>
          <b className="ctl">
            <span className="t3">{on === null ? "…" : on ? "On" : "Off"}</span>
            <Button small disabled={on === null || paused} title={paused ? PAUSED_HINT : undefined} onClick={() => setDialog(on ? "off" : "on")}>{on ? "Turn off…" : "Turn on…"}</Button>
          </b>
      </div>
      {dialog === "on" && <EnrolDialog onClose={() => setDialog(null)} onDone={done} />}
      {dialog === "off" && <DisableDialog onClose={() => setDialog(null)} onDone={done} />}
    </>
  );
}
