import { useDeletionPaused } from "../../state/deletionNotice";
import { useEffect, useState } from "react";
import type { AccountAccess, Grant } from "../../core/account/access";
import { ApiFailure } from "../../core/account/errors";
import { useAuth } from "../../state/account";
import { Button } from "../../ui/primitives/controls";
import { Dialog } from "../../ui/primitives/Dialog";
import { Icon } from "../../ui/primitives/Icon";
import { PageHeader } from "../../ui/primitives/EmptyState";
import { ReauthCancelled, useReauth } from "../account";
import { ActionLink, PortalRow, PortalSection } from "./parts";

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
  const notice = active?.problem ? (
    <div role="alert" className="portal-notice">
      <span>{active.problem}</span>
      <Button tone="quiet" small onClick={retry}>Retry</Button>
    </div>
  ) : !active ? <p role="status" className="portal-notice">Checking account access…</p> : null;
  return { access: active?.access, retry, notice };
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
    <div className="bh"><h2>Active sessions</h2></div>{notice}
    <div className="portal-rows">
      {access?.sessions.map((s) => <PortalRow key={s.id} title={s.current ? "This browser" : names.get(s.device_id) ?? "Other device"}
        detail={`Last active ${new Date(s.last_seen_at).toLocaleString()} · Expires ${new Date(s.expires_at).toLocaleString()}`} />)}
    </div>
    {access && <div className="portal-actions"><Button tone="quiet" small onClick={retry}>Refresh sessions</Button></div>}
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
    <div className="portal-page">
      <PageHeader title="Linked apps" sub="Review access granted to other apps." />
      <div className="pad portal-pad">
        {paused && <p role="status" className="portal-notice">Cancel scheduled deletion before revoking access.</p>}
        {message && <p role="status" className="portal-notice">{message}</p>}{notice}
        {access?.grants.length === 0 && <p>No active grants.</p>}
        <div className="portal-rows">
          {access?.grants.map((g) => <PortalRow key={g.id} title={appName(g)} detail={`${permissions(g)} · Expires ${new Date(g.expires_at).toLocaleString()}`}>
            <Button tone="quiet" small onClick={() => { select(g.id); setMessage(""); }}>Review access</Button>
          </PortalRow>)}
        </div>
        {access && <div className="portal-actions"><Button tone="quiet" small onClick={retry}>Refresh access</Button></div>}
      </div>
    </div>
    {selected && !prompt && <Dialog className="portal-dialog" title={confirming ? `Revoke access for ${appName(selected)}?` : appName(selected)} onClose={() => { if (!busy) close(); }} busy={busy}
      footer={<>
        <Button onClick={close} disabled={busy} data-dialog-focus>Cancel</Button>
        <Button tone="danger" busy={busy} disabled={paused || !!problem} onClick={() => confirming ? void revoke(selected) : confirm(true)}>Revoke access</Button>
      </>}>
      <p>{selected.origin}</p><p>{permissions(selected)}</p>
      {selected.client_id === "compute-web" && selected.scope === "compute:read" &&
        <p>{confirming ? "Running jobs are unaffected." : "This grant cannot start jobs, control machines or read device keys."}</p>}
      <p>Revoking removes only this grant. Other grants stay active and the app can request new access.</p>
      {problem && <p role="alert">{problem}</p>}
    </Dialog>}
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
  return (
    <div className="portal-page">
      <PageHeader title="Account" sub={session?.email} />
      <div className="pad portal-pad">
        <PortalSection title="Account activity">
          <PortalRow title="This browser" detail="Account web · Signed in">
            <ActionLink to="/devices" icon={<Icon name="laptop" />}>Devices</ActionLink>
          </PortalRow>
          <PortalRow title="Linked apps" detail="Check permissions and revoke access.">
            <ActionLink to="/apps">Review</ActionLink>
          </PortalRow>
          <PortalRow title="Sign-in protection" detail={factor === undefined ? "Review your sign-in settings." : factor ? "Two-factor authentication on" : "Password only"}>
            <ActionLink to="/protection">Manage</ActionLink>
          </PortalRow>
          <PortalRow title="Encrypted data" detail="Signing in does not confirm key receipt.">
            <ActionLink to="/encrypted-data">Check sync</ActionLink>
          </PortalRow>
        </PortalSection>
      </div>
    </div>
  );
}

export function EncryptedData() {
  return (
    <div className="portal-page">
      <PageHeader title="Encrypted data" />
      <div className="pad portal-pad">
        <p>Each app checks its own data. Account can’t verify whether another app has received its keys and opened your data.</p>
        <div className="portal-rows">
          <PortalRow title="Planner" detail="Sync status unknown. Open Planner and check the latest change on this device." />
          <PortalRow title="Compute" detail="Key status unknown. Check in Compute. Worker access is separate." />
        </div>
        <PortalSection title="Missing a key?">
          <p>Keep any device that can still open your data signed in. In Devices, choose Connect encrypted data for the other device and compare both screens. Signing in again cannot recover missing keys.</p>
        </PortalSection>
        <div className="portal-actions portal-actions-end">
          <ActionLink to="/protection" tone="secondary">Review protection</ActionLink>
          <ActionLink to="/devices" tone="primary">Devices</ActionLink>
        </div>
      </div>
    </div>
  );
}
