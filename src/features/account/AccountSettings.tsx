import { PairingAvailable } from "./PairingAvailable";
import { RequestedDevice } from "./ApprovalLink";
import { useContext, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ApiFailure } from "../../core/account/errors";
import { authCryptoAvailable, SIGN_IN_UNAVAILABLE } from "../../core/account/authCrypto";
import { configuredEngine } from "../../lib/engine";
import { cryptoLoad } from "../../state/crypto";
import { CryptoProblem } from "./CryptoProblem";
import { Icon } from "../../ui/primitives/Icon";
import { Dialog } from "../../ui/primitives/Dialog";
import { Button } from "../../ui/primitives/controls";
import type { Device } from "../../generated/Device";
import { useAuth } from "../../state/account";
import { removeDevice, signOutEverywhere, verifiedDevices } from "../../state/services/flows";
import { signedOutEverywhere, useSignedOutEverywhere } from "../../state/signedOutEverywhere";
import { ReauthCancelled, useReauth } from "./ConfirmIdentity";
import { PAUSED_HINT, deletionDay, useDeletionPaused, useDeletionScheduledAt } from "../../state/deletionNotice";
import { useCancelDeletion } from "./DeletionBanner";
import { useApprover } from "../../state/useApprover";
import { describeError } from "./messages";

export const PLATFORMS: Record<Device["platform"], string> = {
  web: "Web",
  ios: "iPhone or iPad",
  android: "Android",
  macos: "Mac",
  windows: "Windows",
  linux: "Linux",
};

export function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** "418207" as "418 207", the way it is read out. */
export const groupCode = (code: string) => (code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code);

/** The digits and the device's key fingerprint, side by side with the choice: nothing is approved until "They match". */
export function ApproveDialog({ device, onClose, onDone }: { device: Device; onClose: () => void; onDone: () => void }) {
  const auth = useAuth()!;
  const { services } = auth;
  const [attempt, setAttempt] = useState(0);
  const { controller, state } = useApprover(services, auth.session!, device, attempt);

  const close = () => {
    if (state.phase !== "done" && state.phase !== "closed") void controller.cancel();
    onClose();
  };
  const running = state.phase === "starting" || state.phase === "waiting" || state.phase === "compare" || state.phase === "confirming" || state.phase === "finishing";

  return (
    <Dialog
      title="New sign-in"
      onClose={close}
      footer={
        <>
          {running && <Button data-dialog-focus onClick={() => void controller.cancel()}>Cancel</Button>}
          {state.phase === "compare" && <Button tone="primary" onClick={() => void controller.confirm()}>They match</Button>}
          {state.phase === "done" && <Button tone="primary" data-dialog-focus onClick={onDone}>Done</Button>}
          {state.phase === "closed" && (
            <>
              <Button data-dialog-focus onClick={onClose}>Close</Button>
              <Button tone="primary" onClick={() => setAttempt((n) => n + 1)}>Start again</Button>
            </>
          )}
        </>
      }
    >
      {device.state !== "pending" && (
        <p className="t3 small">
          {device.name} is signed in. Compare the 6 digits on both devices before sharing encrypted data.
        </p>
      )}
      <div className="kv"><span>Device</span><b>{device.name}</b></div>
      <div className="kv"><span>Kind</span><b>{PLATFORMS[device.platform]}</b></div>
      <div className="kv"><span>When</span><b>{when(device.created_at)}</b></div>
      {(state.phase === "starting" || state.phase === "waiting") && (
        <>
          <p className="t3 small" role="status">Waiting for {device.name} to show its code…</p>
          <p className="t3 small">It appears once that device is open and signed in.</p>
        </>
      )}
      {state.phase === "compare" && (
        <>
          <p className="t3 small">{device.name} should show the same 6 digits. Only if they are identical, choose They match.</p>
          <span className="mono code" data-testid="approval-code" aria-label={`Code ${state.sas.split("").join(" ")}`}>{groupCode(state.sas)}</span>
          <div className="kv"><span>Device key</span><b className="mono" data-testid="fingerprint">{state.fingerprint}</b></div>
        </>
      )}
      {(state.phase === "confirming" || state.phase === "finishing") && (
        <>
          <p className="t3 small" role="status">Waiting for {device.name} to confirm…</p>
        </>
      )}
      {state.phase === "done" && (
        <>
          <p className="t3 small" role="status">{device.name} is paired. Check encrypted data in each app.</p>
        </>
      )}
      {state.phase === "closed" && (
        <>
          <p className="err" role="alert">{state.message}</p>
        </>
      )}
    </Dialog>
  );
}

/** The refusal while a deletion is scheduled. */
function SignOutBlockedDialog({ onClose, onThisDevice }: { onClose: () => void; onThisDevice: () => void }) {
  const scheduledAt = useDeletionScheduledAt();
  return (
    <Dialog
      title="Deletion is scheduled"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onThisDevice}>Sign out of this device only</Button>
          <Button tone="primary" data-dialog-focus onClick={onClose}>OK</Button>
        </>
      }
    >
      <p className="t2">Orbyn can’t sign out every session right now.</p>
      <p className="reauth-note">
        <Icon name="info" small /> Sign out everywhere is off while your account is waiting to be deleted.
        {scheduledAt ? ` The deletion is scheduled for ${deletionDay(scheduledAt)}.` : ""} Signing out of this device only still works.
      </p>
    </Dialog>
  );
}

/** Sign out everywhere: what stays and what stops, with Cancel as the default. Asks for the password again if the sign-in is old. */
function SignOutEverywhereDialog({ devices, onClose, onThisDevice }: { devices: number; onClose: () => void; onThisDevice: () => void }) {
  const auth = useAuth()!;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const { run, prompt } = useReauth();

  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await run("To sign out every device", () => signOutEverywhere(auth.services));
    } catch (e) {
      setBusy(false);
      if (e instanceof ReauthCancelled) onClose();
      else if (e instanceof ApiFailure && e.code === "deletion_scheduled") setBlocked(true);
      else setError(describeError(e));
      return;
    }
    signedOutEverywhere.set(true);
    onClose();
    void auth.signOut({ keepDevice: true });
  };

  if (prompt) return <>{prompt}</>;
  if (blocked) return <SignOutBlockedDialog onClose={onClose} onThisDevice={onThisDevice} />;
  return (
    <Dialog
      title="Sign out everywhere?"
      onClose={busy ? () => undefined : onClose}
      footer={
        <>
          <Button data-dialog-focus disabled={busy} onClick={onClose}>Cancel</Button>
          <Button tone="primary" disabled={busy} onClick={() => void go()}>Sign out everywhere</Button>
        </>
      }
    >
      <p className="t2">Every session of your account ends, this one too. Each device keeps its local data until you sign back in.</p>
      <div className="so-cols">
        <div>
          <b>Stays</b>
          <ul>
            <li>Local data on each device</li>
            <li>Each device in your device list, until someone removes it</li>
          </ul>
        </div>
        <div>
          <b>Stops</b>
          <ul>
            <li>Every session of your account, this one too</li>
            <li>Sync on all {devices} devices</li>
          </ul>
        </div>
      </div>
      {error && <p className="err" role="alert">{error}</p>}
    </Dialog>
  );
}

function RemoveDialog({ device, onClose, onDone }: { device: Device; onClose: () => void; onDone: () => void }) {
  const auth = useAuth()!;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const { run, prompt } = useReauth();

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await run(<>To remove {device.name}</>, () => removeDevice(auth.services, auth.session!, device));
      onDone();
    } catch (e) {
      if (e instanceof ReauthCancelled) onClose();
      else setError(describeError(e));
      setBusy(false);
    }
  };

  if (prompt) return <>{prompt}</>;
  return (
    <Dialog
      title={`Remove “${device.name}”?`}
      onClose={onClose}
      footer={
        <>
          <Button data-dialog-focus onClick={onClose}>Cancel</Button>
          <Button tone="danger" disabled={busy} onClick={() => void remove()}>Remove</Button>
        </>
      }
    >
      <p className="t3 small">It is signed out at once and can’t open your Orbyn data until you approve it again.</p>
      {error && <p className="err" role="alert">{error}</p>}
    </Dialog>
  );
}

/** The steps of adding a device. */
export function AddDeviceSteps() {
  return (
    <ol className="steps">
      <li>On the new device, open an Orbyn app and sign in with your email and password.</li>
      <li>In Orbyn Account, open Devices. Choose Approve for a pending device or Connect encrypted data for a signed-in device.</li>
      <li>Both devices show the same 6 digits. If they match, choose They match on each.</li>
    </ol>
  );
}

function AddDeviceDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog
      title="Add a device"
      onClose={onClose}
      footer={<Button tone="primary" data-dialog-focus onClick={onClose}>Done</Button>}
    >
      <AddDeviceSteps />
    </Dialog>
  );
}

function EngineNotice() {
  const { services } = useAuth()!;
  const message = useSyncExternalStore(services.engine.notice.subscribe, services.engine.notice.get);
  useEffect(() => {
    void services.engine.notice.refresh();
  }, [services]);
  if (!message) return null;
  return (
    <div className="card" role="status" style={{ gap: "var(--sp-6)" }}>
      <span className="t3">{message}</span>
      <Button small onClick={() => services.engine.notice.clear()}>Dismiss</Button>
    </div>
  );
}

/** Trusted devices management, pending sign-in approval, device removal, and sign out everywhere. */
export function DevicesManager({ onRemoved }: { onRemoved?: () => void } = {}) {
  const requested = useContext(RequestedDevice);
  const pairing = useContext(PairingAvailable);
  const auth = useAuth()!;
  useEffect(() => signedOutEverywhere.set(false), []);
  const { session, services } = auth;
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [verified, setVerified] = useState<Set<string> | null>();
  const request = useRef<symbol | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [approving, setApproving] = useState<Device | null>(null);
  const [removing, setRemoving] = useState<Device | null>(null);
  const [adding, setAdding] = useState(false);
  // A later capability change must never restart a previous approval.
  if (!pairing && approving) setApproving(null);
  if (!pairing && adding) setAdding(false);
  const [everywhere, setEverywhere] = useState<"confirm" | "blocked" | null>(null);
  const paused = useDeletionPaused();
  const { cancel: cancelDeletion, busy: cancelling } = useCancelDeletion();

  const load = useCallback(() => {
    const id = Symbol();
    request.current = id;
    return services.api.devices().then(async (list) => {
      if (id !== request.current) return;
      setVerified(undefined);
      setError(null);
      setDevices(list.devices);
      if (session?.deviceState === "trusted") {
        const result = await verifiedDevices(services, session, list);
        if (id === request.current) setVerified(result);
      }
    }, (e: unknown) => {
      if (id !== request.current) return;
      setVerified(undefined);
      if (!(e instanceof ApiFailure && e.status === 401)) setError(describeError(e));
    });
  }, [services, session]);

  useEffect(() => {
    void load();
    return () => { request.current = null; };
  }, [load]);

  const needsApproval = (d: Device) => pairing && session?.deviceState === "trusted" && !d.current && verified != null && !verified.has(d.id);

  return (
    <>
      <EngineNotice />
      <div className="bh"><b>Devices</b><span>{devices?.length ?? ""}</span></div>
      {paused && (
        <div className="card" role="status">
          <b><Icon name="alert" small /> Adding devices is paused</b>
          <span className="t3">While your account is scheduled for deletion you can’t add or remove devices, change protection, turn two-factor on or off, or sign out everywhere. Signing out on this device still works.</span>
          <span><Button tone="primary" small disabled={cancelling} onClick={() => void cancelDeletion()}>Cancel deletion</Button></span>
        </div>
      )}
      {error && <p className="err" role="alert">{error} <Button tone="quiet" small onClick={() => void load()}>Retry</Button></p>}
      {verified === null && (
        <div className="card" role="alert">
          <span>We couldn’t verify the device list. Approval is unavailable until verification succeeds.</span>
          <span className="t3">Try again or open Devices in the trusted browser profile you used to sign up.</span>
          <span><Button tone="primary" small onClick={() => void load()}>Retry verification</Button></span>
        </div>
      )}
      {requested && devices && !devices.some((d) => d.id === requested && !d.current) && (
        <p role="status">This request is no longer pending or belongs to another account. Check the signed-in account before continuing.</p>
      )}
      <ul className="card" style={{ gap: 0, padding: "0 var(--sp-14)" }} aria-label="Devices">
        {(devices ?? []).map((d, i, all) => (
          <li key={d.id} className="kv device-row" style={{ minHeight: "var(--sp-44)", borderBottom: i < all.length - 1 ? "var(--bw) solid var(--color-border)" : undefined }}>
            <span>
              {d.name}
              {d.id === requested && !d.current && <strong className="amber-text"> · Device from this link. Check the device before continuing.</strong>}
              {d.current && <span className="t3"> · this device</span>}
            </span>
            <b className="ctl">
              {d.state === "pending" ? (
                <span className="amber-text">Waiting for approval</span>
              ) : needsApproval(d) ? (
                <span className="amber-text">Signed in · Encrypted data not connected</span>
              ) : (
                <span className="t3">Added {when(d.created_at)}</span>
              )}
              {needsApproval(d) && (
                <Button
                  small
                  disabled={paused}
                  title={paused ? PAUSED_HINT : undefined}
                  aria-label={d.state === "pending" ? `Approve ${d.name}` : `Connect encrypted data with ${d.name}`}
                  onClick={() => setApproving(d)}
                >
                  {d.state === "pending" ? "Approve" : "Connect encrypted data"}
                </Button>
              )}
              {!d.current && <span className="t3">·</span>}
              {!d.current && (
                <Button
                  tone="quiet"
                  small
                  disabled={paused}
                  title={paused ? PAUSED_HINT : undefined}
                  aria-label={`Remove ${d.name}`}
                  onClick={() => setRemoving(d)}
                >
                  Remove
                </Button>
              )}
            </b>
          </li>
        ))}
      </ul>
      <div className="account-actions">
        <Button onClick={() => void load()}>Refresh</Button>
        {pairing && <Button disabled={paused} title={paused ? PAUSED_HINT : undefined} icon={<Icon name="plus" small />} onClick={() => setAdding(true)}>
          Add a device
        </Button>}
      </div>

      <div className="bh"><b>Sessions</b><span></span></div>
      <div className="card" style={{ gap: 0, padding: "0 var(--sp-14)" }}>
        <div className="kv" style={{ height: "var(--sp-52)" }}>
          <span>Ends every session, including this one.</span>
          <b className="ctl">
            <Button onClick={() => setEverywhere(paused ? "blocked" : "confirm")}>Sign out everywhere</Button>
          </b>
        </div>
      </div>

      {everywhere === "confirm" && (
        <SignOutEverywhereDialog
          devices={devices?.filter((d) => d.state === "trusted").length ?? 0}
          onClose={() => setEverywhere(null)}
          onThisDevice={() => {
            setEverywhere(null);
            void auth.signOut({ keepDevice: true });
          }}
        />
      )}
      {everywhere === "blocked" && (
        <SignOutBlockedDialog
          onClose={() => setEverywhere(null)}
          onThisDevice={() => {
            setEverywhere(null);
            void auth.signOut({ keepDevice: true });
          }}
        />
      )}
      {pairing && approving && (
        <ApproveDialog
          device={approving}
          onClose={() => setApproving(null)}
          onDone={() => {
            setApproving(null);
            void load();
          }}
        />
      )}
      {removing && (
        <RemoveDialog
          device={removing}
          onClose={() => setRemoving(null)}
          onDone={() => {
            setRemoving(null);
            onRemoved?.();
            void load();
          }}
        />
      )}
      {pairing && adding && <AddDeviceDialog onClose={() => setAdding(false)} />}
    </>
  );
}

/** Account settings summary and devices management. */
export function AccountSettings() {
  const auth = useAuth();
  const endedEverywhere = useSignedOutEverywhere();
  if (!auth) return <p className="quiet">Accounts aren’t part of this build.</p>;
  if (auth.status === "signedIn") return <DevicesManager />;
  return (
    <>
      {endedEverywhere && (
        <div className="card" role="status" style={{ gap: "var(--sp-6)" }}>
          <b style={{ fontWeight: "var(--fw-medium)" }}><Icon name="ok" small /> Signed out everywhere.</b>
          <span className="t3">Every session of your account ended, this one too.</span>
          <span><Button small onClick={() => signedOutEverywhere.set(false)}>Dismiss</Button></span>
        </div>
      )}
      <div className="card" style={{ gap: "var(--sp-6)" }}>
        <b style={{ fontWeight: "var(--fw-medium)" }}>Not signed in</b>
        {!authCryptoAvailable() && !configuredEngine() && cryptoLoad.get() !== "failed" && <span className="t3 small">{SIGN_IN_UNAVAILABLE}.</span>}
        <CryptoProblem />
      </div>
      <div className="account-actions">
        <Button onClick={() => auth.openAuth("signup")}>Create an account</Button>
        <Button tone="primary" onClick={() => auth.openAuth("signin")}>Sign in</Button>
      </div>
    </>
  );
}
