import { useDeletionPaused } from "../../state/deletionNotice";
import { useEffect, useState, type ReactNode } from "react";
import type { AccountAccess, Grant } from "../../core/account/access";
import { ApiFailure } from "../../core/account/errors";
import { useAuth } from "../../state/account";
import { Link } from "../../state/router";
import { Icon } from "../../ui/primitives/Icon";
import { Modal } from "../../ui/primitives/Modal";
import { ReauthCancelled, useReauth } from "../account";

function useAccess() {
  const { services, session } = useAuth()!;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ owner: typeof session; attempt: number; access?: AccountAccess; problem?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      if (document.visibilityState !== "hidden") setAttempt((n) => n + 1);
    };
    window.addEventListener("pageshow", refresh);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    const current = () => !controller.signal.aborted && services.tokens.getSession() === session;
    void services.api.accountAccess(controller.signal).then((access) => {
      if (!current()) return;
      const now = services.now();
      const valid = (row: { expires_at: string }) => Date.parse(row.expires_at) > now;
      const grants = access.grants.filter(valid);
      const sessions = access.sessions.filter(valid);
      setResult({ owner: session, attempt, access: { grants, sessions } });
      const next = [...grants, ...sessions].reduce((soonest, row) => Math.min(soonest, Date.parse(row.expires_at)), Infinity);
      if (Number.isFinite(next)) timer = setTimeout(() => setAttempt((n) => n + 1), Math.min(next - now, 2_147_483_647));
    }, (error: unknown) => {
      if (!current()) return;
      const problem = error instanceof ApiFailure && [404, 405, 501].includes(error.status)
        ? "This server needs an update to show account access."
        : "Couldn’t check account access. Check your connection and try again.";
      setResult({ owner: session, attempt, problem });
    });
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [attempt, services, session]);
  const active = result?.owner === session && result.attempt === attempt ? result : undefined;
  const retry = () => setAttempt((n) => n + 1);
  const notice = active?.problem ? <p role="alert">{active.problem} <button className="link-btn" onClick={retry}>Retry</button></p>
    : !active ? <p role="status">Checking account access…</p> : null;
  return { access: active?.access, retry, notice };
}

function Row({ title, detail, children }: { title: string; detail: string; children?: ReactNode }) {
  return <div className="journey-row"><div><strong>{title}</strong><p>{detail}</p></div>{children}</div>;
}

export function SessionHistory() {
  const { access, notice, retry } = useAccess();
  const { session, services } = useAuth()!;
  const [names, setNames] = useState(new Map<string, string>());
  useEffect(() => {
    let active = true;
    void services.api.devices().then(({ devices }) => {
      if (active && services.tokens.getSession() === session) setNames(new Map(devices.map((d) => [d.id, d.name])));
    }, () => undefined);
    return () => { active = false; };
  }, [services, session]);
  return <section aria-label="Active sessions">
    <h2>Active sessions</h2>{notice}
    {access?.sessions.map((s) => <Row key={s.id} title={s.current ? "This browser" : names.get(s.device_id) ?? "Other device"}
      detail={`Last active ${new Date(s.last_seen_at).toLocaleString()} · Expires ${new Date(s.expires_at).toLocaleString()}`} />)}
    {access && <button className="link-btn" onClick={retry}>Refresh sessions</button>}
  </section>;
}

const appName = (grant: Grant) => grant.client_id === "compute-web" ? "Compute web" : grant.client_id;
const permissions = (grant: Grant) => grant.client_id === "compute-web" && grant.scope === "compute:read"
  ? "Read only · Fleet, queue and job status" : grant.scope;

export function LinkedApps() {
  const { services, session } = useAuth()!;
  const { access, notice, retry } = useAccess();
  const [selectedId, select] = useState<string>();
  const selected = access?.grants.find((grant) => grant.id === selectedId);
  const [confirming, confirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState("");
  const { run, prompt } = useReauth();
  const paused = useDeletionPaused();
  const close = () => { select(undefined); confirm(false); setProblem(""); };
  if (selectedId && !selected && !busy) close();
  async function revoke(grant: Grant) {
    if (busy || paused || !session) return;
    setBusy(true);
    setProblem("");
    try {
      await run("To revoke app access", () => {
        const current = services.tokens.getSession();
        if (!current || current.accountId !== session.accountId || current.deviceId !== session.deviceId ||
            current.deviceState !== "trusted" || Date.parse(grant.expires_at) <= services.now()) throw new ReauthCancelled();
        return services.api.revokeGrant(grant.id);
      });
      close();
      setMessage(`Access revoked for ${appName(grant)}.`);
      retry();
    } catch (error) {
      if (error instanceof ReauthCancelled) close();
      else if (error instanceof ApiFailure && error.status === 409 && error.code === "deletion_scheduled") {
        setProblem("Cancel scheduled deletion before revoking access.");
      } else setProblem("Couldn’t confirm revocation. Close this dialog and refresh access before trying again.");
    } finally {
      setBusy(false);
    }
  }
  return <>
    <h1>Linked apps</h1><p>Review access granted to other apps.</p>
    {paused && <p role="status">Cancel scheduled deletion before revoking access.</p>}
    {message && <p role="status">{message}</p>}{notice}
    {access?.grants.length === 0 && <p>No active grants.</p>}
    {access?.grants.map((g) => <Row key={g.id} title={appName(g)} detail={`${permissions(g)} · Expires ${new Date(g.expires_at).toLocaleString()}`}>
      <button className="ghost" onClick={() => { select(g.id); setMessage(""); }}>Review access</button>
    </Row>)}
    {access && <button className="link-btn" onClick={retry}>Refresh access</button>}
    {selected && !prompt && <Modal label={confirming ? "Revoke access?" : appName(selected)} onClose={() => { if (!busy) close(); }}>
      <h2>{confirming ? `Revoke access for ${appName(selected)}?` : appName(selected)}</h2>
      <p>{selected.origin}</p><p>{permissions(selected)}</p>
      {selected.client_id === "compute-web" && selected.scope === "compute:read" &&
        <p>{confirming ? "Running jobs are unaffected." : "This grant cannot start jobs, control machines or read device keys."}</p>}
      <p>Revoking removes only this grant. Other grants stay active and the app can request new access.</p>
      {problem && <p role="alert">{problem}</p>}
      <div className="dialog-actions">
        <button className="ghost" disabled={busy} onClick={close}>Cancel</button>
        <button className="btn" disabled={busy || paused || !!problem} onClick={() => confirming ? void revoke(selected) : confirm(true)}>Revoke access</button>
      </div>
    </Modal>}
    {prompt}
  </>;
}

export function Overview() {
  const { session, services } = useAuth()!;
  const [factor, setFactor] = useState<boolean>();
  useEffect(() => {
    let live = true;
    void services.api.currentDevice().then((state) => {
      if (live && session === services.tokens.getSession() && state.device.id === session?.deviceId) setFactor(state.totp_enabled);
    }, () => undefined);
    return () => { live = false; };
  }, [services, session]);
  return <>
    <h1>Your account</h1><p>{session?.email}</p>
    <h2>Account activity</h2>
    <Row title="This browser" detail="Account web · Signed in"><Link className="ghost" to="/devices"><Icon name="laptop" />Devices</Link></Row>
    <Row title="Linked apps" detail="Check permissions and revoke access."><Link className="ghost" to="/apps">Review</Link></Row>
    <Row title="Sign-in protection" detail={factor === undefined ? "Review your sign-in settings." : factor ? "Two-factor authentication on" : "Password only"}><Link className="ghost" to="/protection">Manage</Link></Row>
    <Row title="Encrypted data" detail="Signing in does not confirm key receipt."><Link className="ghost" to="/encrypted-data">Check sync</Link></Row>
  </>;
}

export function EncryptedData() {
  return <>
    <h1>Encrypted data</h1><p>Each app checks its own data. Account can’t verify whether another app has received its keys and opened your data.</p>
    <Row title="Planner" detail="Sync status unknown. Open Planner and check the latest change on this device." />
    <Row title="Compute" detail="Key status unknown. Check in Compute. Worker access is separate." />
    <h2>Missing a key?</h2><p>Keep any device that can still open your data signed in. In Devices, choose Connect encrypted data for the other device and compare both screens. Signing in again cannot recover missing keys.</p>
    <div className="dialog-actions"><Link className="ghost" to="/protection">Review protection</Link><Link className="btn" to="/devices">Devices</Link></div>
  </>;
}
