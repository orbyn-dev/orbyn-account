import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { ApiFailure } from "../../core/account/errors";
import { useNow } from "../../state/clock";
import { useAuth } from "../../state/account";
import { CANCEL_FAILED_TEXT, deleteIntent, deletionDay, deletionNotice, useDeletionScheduledAt } from "../../state/deletionNotice";
import { scheduleDeletion } from "../../state/services/flows";
import { BusyButton } from "../../ui/primitives/BusyButton";
import { Icon } from "../../ui/primitives/Icon";
import { Dialog } from "../../ui/primitives/Dialog";
import { Button } from "../../ui/primitives/controls";
import { describeError } from "./messages";
import { refreshDeletionNotice, useCancelDeletion } from "./DeletionBanner";

const digits = (value: string) => value.replace(/\D/g, "").slice(0, 6);
/** A recovery code as the engine prints it, `XXXXX-XXXXX`: capitals and digits, ten at most, with the dash put in. */
const recoveryCode = (value: string) => {
  const text = value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10);
  return text.length > 5 ? `${text.slice(0, 5)}-${text.slice(5)}` : text;
};
const WEEK_MS = 7 * 86_400_000;

type Step = "form" | "stale" | "scheduled";

function AccountScope() {
  return (
    <div className="scope2">
      <span className="appi" aria-hidden="true"><Icon name="shield" small /></span>
      <div>
        <b>All Orbyn apps</b>
        <span className="t3">Your account and anything you’ve saved across your Orbyn apps.</span>
      </div>
    </div>
  );
}

function DeleteDialog({ onClose }: { onClose: () => void }) {
  const auth = useAuth()!;
  const session = auth.session!;
  const now = useNow();
  /** Whether the account has two-factor on: the engine says. Null until it has. */
  const [totp, setTotp] = useState<boolean | null>(null);
  /** Whether the engine could not say whether two-factor is on: then no form is offered, since a code might be needed. */
  const [totpError, setTotpError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [recovery, setRecovery] = useState(false);
  const [factor, setFactor] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("form");
  /** When the deletion was scheduled for, once it is. */
  const [scheduled, setScheduled] = useState<string | null>(null);
  /** A validation error keeps the typed code and takes focus, following the journey rule. */
  const errorRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);
  const { cancel, busy: cancelling } = useCancelDeletion();

  useEffect(() => {
    let live = true;
    void auth.services.api.currentDevice().then(
      (d) => live && setTotp(d.totp_enabled),
      () => live && setTotpError(true),
    );
    return () => {
      live = false;
    };
  }, [auth.services, attempt]);

  const day = deletionDay(new Date(now.getTime() + WEEK_MS).toISOString());
  // A recovery code is complete at ten letters or digits, with or without its dash (the engine's `XXXXX-XXXXX`).
  const factorOk = totp === false || (totp === true && (recovery ? factor.replace(/[\s-]/g, "").length === 10 : digits(factor).length === 6));
  const trusted = session.deviceState === "trusted";

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!factorOk || busy || totp === null) return;
    setBusy(true);
    setError(null);
    try {
      const at = await scheduleDeletion(auth.services, session, totp ? (recovery ? { recoveryCode: factor.trim() } : { code: digits(factor) }) : {});
      deletionNotice.set(at);
      setFactor(""); // a code is used once
      setScheduled(at);
      setStep("scheduled");
    } catch (e) {
      if (e instanceof ApiFailure && e.code === "reauthentication_required") setStep("stale");
      else if (e instanceof ApiFailure && e.code === "deletion_scheduled") {
        // Already scheduled (another device did it): the banner and the row take over.
        await refreshDeletionNotice(auth.services);
        onClose();
      } else if (e instanceof ApiFailure && e.code === "second_factor_failed") {
        // The dialog stays open with the code where it was typed, and Delete account stays available.
        setError(recovery ? "That recovery code isn’t right, or it has been used already." : "That code isn’t right. Use the current code from your authenticator app.");
      } else setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  if (!trusted) {
    return (
      <Dialog
        title="Delete your Orbyn account?"
        onClose={onClose}
        footer={
          <>
            <Button data-dialog-focus onClick={onClose}>Cancel</Button>
            <Button tone="primary" onClick={() => { onClose(); auth.openAuth("cant"); }}>Approve this browser</Button>
          </>
        }
      >
        <p className="t3">You can only delete your account from a trusted device. This browser isn’t one. Use the Orbyn app on your Mac or phone, or approve this browser from a trusted device first.</p>
      </Dialog>
    );
  }

  if (step === "stale") {
    return (
      <Dialog
        key="stale"
        title="Delete your Orbyn account?"
        onClose={onClose}
        footer={
          <>
            <Button data-dialog-focus onClick={onClose}>Cancel</Button>
            <Button
              tone="primary"
              onClick={() => {
                deleteIntent.want();
                onClose();
                auth.openAuth("signin");
              }}
            >
              Sign in again
            </Button>
          </>
        }
      >
        <p className="t3">For your safety, deleting an account needs a sign-in from the last 10 minutes. Sign in again and you’ll come straight back here.</p>
      </Dialog>
    );
  }

  if (step === "scheduled" && scheduled) {
    return (
      <Dialog
        key="scheduled"
        title="Deletion scheduled"
        onClose={onClose}
        footer={
          <>
            <Button
              tone="primary"
              disabled={cancelling}
              onClick={() => {
                void cancel().then(onClose);
              }}
            >
              Cancel deletion
            </Button>
            <Button data-dialog-focus onClick={onClose}>Done</Button>
          </>
        }
      >
        <span className="pv-ok"><Icon name="check2" size={22} /></span>
        <span className="t2">Your account will be deleted on {deletionDay(scheduled)}. Everything keeps working until then.</span>
        <span className="t3 small">We emailed {session.email} a link to cancel. It works without signing in.</span>
        <span className="t3 small">Until then you can’t add or remove devices, change protection, change two-factor or sign out everywhere.</span>
      </Dialog>
    );
  }

  // The engine could not say whether two-factor is on, so no form is offered: it might need a code, and the person would be stuck.
  if (totpError) {
    return (
      <Dialog
        key="check-failed"
        title="Delete your Orbyn account?"
        onClose={onClose}
        footer={
          <>
            <Button data-dialog-focus onClick={onClose}>Cancel</Button>
            <Button tone="primary" onClick={() => { setTotpError(false); setAttempt((n) => n + 1); }}>Try again</Button>
          </>
        }
      >
        <p className="t3" role="alert">Orbyn couldn’t check whether two-factor is on for your account, so it can’t ask for the right code. Nothing was deleted.</p>
      </Dialog>
    );
  }

  return (
    <Dialog
      title="Delete your Orbyn account?"
      onClose={busy ? () => undefined : onClose}
      footer={
        <>
          <Button data-dialog-focus disabled={busy} onClick={onClose}>Cancel</Button>
          <BusyButton type="button" className="btn btn-danger" busy={busy} disabled={!factorOk || totp === null} idle="Delete account" working="Deleting…" onClick={() => void submit()} />
        </>
      }
    >
      <form onSubmit={(e) => void submit(e)} aria-label="Delete your Orbyn account" className="delete-form">
        <p className="t3">
          Your account will be deleted on <b style={{ fontWeight: "var(--fw-medium)" }}>{day}, 7 days from now.</b> Until then everything keeps working, and you can cancel from Delete account or from the email we send.
        </p>
        <div><AccountScope /></div>
        <p className="t3">
          After {day}, it is gone from Orbyn’s servers and from every device the next time it opens. Orbyn keeps a record that the account was deleted and the day, with no email and no content. This can’t be undone.
        </p>
        {totp === true && (
          <div className="field">
            <label htmlFor="del-code">{recovery ? "Recovery code" : "Two-factor code"}</label>
            <input
              key={recovery ? "recovery" : "code"}
              id="del-code"
              className="input mono-field"
              inputMode={recovery ? "text" : "numeric"}
              autoComplete="one-time-code"
              autoCapitalize="characters"
              value={factor}
              disabled={busy}
              onChange={(e) => {
                setFactor(recovery ? recoveryCode(e.target.value) : e.target.value);
                setError(null);
              }}
              aria-invalid={error ? true : undefined}
              aria-describedby="del-hint"
            />
            {error ? <span ref={errorRef} tabIndex={-1} id="del-hint" className="field-error" role="alert">{error}</span> : <span id="del-hint" className="field-hint">{recovery ? "Each recovery code works once." : "From your authenticator app."}</span>}
            <Button tone="quiet" small onClick={() => { setRecovery(!recovery); setFactor(""); setError(null); }}>
              {recovery ? "Use your authenticator code instead" : "Use a recovery code"}
            </Button>
          </div>
        )}
        {totp !== true && error && <span ref={errorRef} tabIndex={-1} className="err" role="alert">{error}</span>}
      </form>
    </Dialog>
  );
}

/**
 * The Delete account row, under Export your data so export comes first. While a deletion is scheduled it becomes the date with a
 * Cancel deletion button. Only a signed-in device shows it.
 */
export function DeleteAccountRow() {
  const auth = useAuth();
  const [open, setOpen] = useState(false);
  const scheduled = useDeletionScheduledAt();
  const { cancel, busy, failed } = useCancelDeletion();
  // "Sign in again" from the dialog: once the person has signed in, the dialog is open again.
  const reopened = useSyncExternalStore(deleteIntent.subscribe, deleteIntent.count);
  const [seen, setSeen] = useState(reopened);
  if (reopened !== seen) {
    setSeen(reopened);
    setOpen(true);
  }
  if (!auth?.session) return null;
  const dialog = open ? <DeleteDialog onClose={() => setOpen(false)} /> : null;
  if (scheduled) {
    return (
      <>
        <div className="srow">
          <div className="lab2"><b>Deletion scheduled for {deletionDay(scheduled)}</b>{failed ? <small className="err" role="alert">{CANCEL_FAILED_TEXT}</small> : <small>Everything still works until then. Cancel any time.</small>}</div>
          <BusyButton className="btn btn-primary btn-small" busy={busy} idle={failed ? "Try again" : "Cancel deletion"} working="Cancelling…" onClick={() => void cancel()} />
        </div>
        {dialog}
      </>
    );
  }
  return (
    <>
      <div className="srow">
        <div className="lab2"><b>Delete account</b><small>Deletes your Orbyn account and its data in every Orbyn app, after 7 days.</small></div>
        <Button small tone="danger" onClick={() => setOpen(true)}>Delete account…</Button>
      </div>
      {dialog}
    </>
  );
}
