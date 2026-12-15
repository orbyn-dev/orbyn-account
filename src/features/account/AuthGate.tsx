import { deviceActions } from "../../core/account/deviceActions";
import { PairingAvailable } from "./PairingAvailable";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { useAuth } from "../../state/account";
import { accountCheck, deletedAccount } from "../../data/account/deletedAccount";
import type { AuthScreen } from "../../state/account";
import { AuthScreens } from "./AuthScreens";
import { CheckingAccount, DeletedAccountScreen } from "./DeletedAccount";
import { DeletionBanner, DeletionWatcher } from "./DeletionBanner";
import { KeysNotSaved } from "./KeysNotSaved";
import { PendingScreen } from "./PendingScreen";
import { CryptoProblem } from "./CryptoProblem";

/**
 * A trusted device can be asked to pair again (another device no longer trusts it). The server
 * returns an approval from `GET /v1/devices/current` for any device it is addressed to, so a signed-in
 * device asks now and then. It only tells the person: nothing is joined, and no nonce is sent, until
 * they tap "Connect encrypted data". Dismissing hides the notice for that approval.
 */
function useIncomingApproval() {
  const auth = useAuth();
  const session = auth?.session;
  const [pairingSession, setPairingSession] = useState<typeof session>(null);
  const [incoming, setIncoming] = useState<{ session: typeof session; id: string } | null>(null);
  const id = incoming && incoming.session === session ? incoming.id : null;
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [accepted, setAccepted] = useState<string | null>(null);
  const active = auth?.status === "signedIn";
  const services = auth?.services;
  useEffect(() => {
    if (!active || !services || !session) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const lifetime = new AbortController();
    let busy = false;
    let queued = false;
    const ask = () => {
      if (busy) {
        queued = true;
        return;
      }
      busy = true;
      clearTimeout(timer);
      void services.api.currentDevice(lifetime.signal).then((current) => {
        if (!live || services.tokens.getSession() !== session) return;
        if (current?.device?.current !== true || current.device.id !== session.deviceId ||
            (current.device.state !== "pending" && current.device.state !== "trusted")) {
          setPairingSession(null);
          setIncoming(null);
          setAccepted(null);
          return;
        }
        if (current.device.state === "pending") {
          void services.tokens.update({ deviceState: "pending" });
          return;
        }
        if (!deviceActions(current).pairing) {
          setPairingSession(null);
          setIncoming(null);
          setAccepted(null);
          return;
        }
        setPairingSession(session);
        // Preserve an active comparison until its controller checks the signed receipt.
        if (accepted !== null && accepted === id) return;
        const approval = current.approval;
        setIncoming(approval?.device_id === session.deviceId ? { session, id: approval.id } : null);
      }, () => undefined).finally(() => {
        busy = false;
        if (!live || services.tokens.getSession() !== session) return;
        timer = setTimeout(ask, queued ? 0 : services.poll.maxMs);
        queued = false;
      });
    };
    ask();
    window.addEventListener("online", ask);
    window.addEventListener("pageshow", ask);
    document.addEventListener("visibilitychange", ask);
    return () => {
      live = false;
      lifetime.abort();
      clearTimeout(timer);
      window.removeEventListener("online", ask);
      window.removeEventListener("pageshow", ask);
      document.removeEventListener("visibilitychange", ask);
    };
  }, [active, services, session, accepted, id]);
  const hidden = id !== null && dismissed.includes(id);
  return {
    pairing: !!session && pairingSession === session,
    id: hidden ? null : id,
    accepted: accepted !== null && accepted === id,
    accept: () => setAccepted(id),
    dismiss: () => {
      if (id) setDismissed((d) => [...d, id]);
      setAccepted(null);
    },
  };
}

/** A passive notice: it joins nothing and sends nothing until the person agrees. */
function RepairNotice({ onApprove, onDismiss }: { onApprove: () => void; onDismiss: () => void }) {
  return (
    <aside className="card" role="status" aria-label="Approval request" style={{ position: "fixed", top: "var(--sp-12)", right: "var(--sp-12)", zIndex: 60, maxWidth: "var(--sp-320)", gap: "var(--sp-8)" }}>
      <b style={{ fontWeight: "var(--fw-medium)" }}>Another device wants to connect encrypted data</b>
      <span className="t3 small">Continue only if you started this request. Compare the 6 digits on both devices.</span>
      <div className="dialog-actions">
        <button type="button" className="ghost" onClick={onDismiss}>Dismiss</button>
        <button type="button" className="btn" onClick={onApprove}>Connect encrypted data</button>
      </div>
    </aside>
  );
}

/** The page a link opened: /sign-up and /sign-in (the Start over page links to them) go straight to that screen. */
export function screenAtAddress(): AuthScreen {
  const path = window.location.pathname.replace(/\/+$/, "");
  return path === "/sign-up" ? "signup" : path === "/sign-in" ? "signin" : "landing";
}

/** Shows the public pages while signed out, the approval screen while a device waits, and the account portal otherwise. */
export function AuthGate({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const incoming = useIncomingApproval();
  const deleted = useSyncExternalStore(deletedAccount.subscribe, deletedAccount.get);
  const checking = useSyncExternalStore(accountCheck.subscribe, accountCheck.get);
  /** Where the sign-up or sign-in the person chose on the deleted-account screen opens. */
  const [leaveTo, setLeaveTo] = useState<AuthScreen>(screenAtAddress);
  if (!auth) return <>{children}</>;
  // The account was deleted: nothing else opens until the person has chosen what to do with this browser's copy.
  if (deleted) {
    return (
      <DeletedAccountScreen
        account={deleted}
        services={auth.services}
        onLeave={(to) => {
          setLeaveTo(to);
          deletedAccount.set(null);
        }}
      />
    );
  }
  if (auth.status === "loading") return (
    <main className="public-page"><div className="authcard">
      {auth.bootstrapProblem ? <>
        <h1>Connection interrupted</h1>
        <p role="alert">{auth.bootstrapProblem}</p>
        <button type="button" className="btn" onClick={auth.retryBootstrap}>Retry</button>
      </> : <>
        <h1>Checking this browser…</h1>
        <progress aria-label="Checking session" />
        <CryptoProblem />
      </>}
    </div></main>
  );
  // A 401 just ended the session and the status check is under way: nothing of the landing shows until it answers.
  if (checking && auth.status === "landing") return <CheckingAccount />;
  if (auth.status === "landing") {
    return (
      <>
        {auth.problem && <p className="err" role="alert" style={{ position: "fixed", top: "var(--sp-8)", left: "var(--sp-16)", right: "var(--sp-16)", zIndex: 60 }}>{auth.problem}</p>}
        {auth.services.tokens.wasDenied() && <p className="journey-denied" role="status">This browser’s access ended. Sign in again to request access.</p>}
        <AuthScreens start={leaveTo} />
      </>
    );
  }
  if (auth.status === "pending") {
    return (
      <>
        <DeletionWatcher />
        <DeletionBanner />
        <PendingScreen />
      </>
    );
  }
  // The keys could not be stored: nothing else opens until they are saved or the tab is closed.
  if (auth.status === "signedIn" && auth.keysInMemory && !auth.memoryAccepted) return <KeysNotSaved />;
  if (auth.status === "signedIn" && incoming.id && incoming.accepted) return <PendingScreen key={incoming.id} repair onDone={incoming.dismiss} />;
  // Over the portal: the portal stays mounted but hidden, so coming back finds
  // the page as it was. It is always in the same wrapper, which takes no part in the layout.
  return (
    <>
      <div hidden={auth.overlay !== null} style={auth.overlay ? undefined : { display: "contents" }}>
        <PairingAvailable.Provider value={incoming.pairing}>{children}</PairingAvailable.Provider>
      </div>
      {auth.overlay && <AuthScreens start={auth.overlay} />}
      {auth.status === "signedIn" && <DeletionWatcher />}
      {auth.status === "signedIn" && incoming.id && <RepairNotice onApprove={incoming.accept} onDismiss={incoming.dismiss} />}
    </>
  );
}
