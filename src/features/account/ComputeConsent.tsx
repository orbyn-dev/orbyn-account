import { useRef, useState } from "react";
import { configuredEngine } from "../../lib/engine";
import { MemoryOnlyGuard } from "./MemoryOnlyGuard";
import { useAuth } from "../../state/account";
import { Button } from "../../ui/primitives/controls";

const environments = new Map([
  ["https://account.orbyn.dev", ["https://api.orbyn.dev", "https://compute.orbyn.dev/"]],
  ["https://account-staging.orbyn.dev", ["https://api-staging.orbyn.dev", "https://compute-staging.orbyn.dev/"]],
  ["http://127.0.0.1:5174", ["http://127.0.0.1:8080", "http://127.0.0.1:19090/"]],
]);
const randomValue = /^[A-Za-z0-9_-]{43}$/;

/** Never redirect to a caller-supplied origin, even on cancellation or failure. */
export function computeRequest(url: URL, engine: string | null) {
  const registered = environments.get(url.origin);
  if (!registered || registered[0] !== engine || url.username || url.password || url.pathname !== "/sign-in" || url.hash) return null;
  const redirect = registered[1]!;
  const query = url.searchParams;
  const state = query.get("state");
  const challenge = query.get("code_challenge");
  if (query.size !== 7 || query.get("response_type") !== "code" || query.get("client_id") !== "compute-web" ||
      query.get("scope") !== "compute:read" || query.get("redirect_uri") !== redirect ||
      query.get("code_challenge_method") !== "S256" || !state || !randomValue.test(state) ||
      !challenge || !randomValue.test(challenge)) return null;
  return { redirect, state, challenge };
}

export function ComputeConsent({ replace = (url) => window.location.replace(url) }: {
  replace?: (url: string) => void;
}) {
  const auth = useAuth();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const submitting = useRef(false);
  const request = computeRequest(new URL(window.location.href), configuredEngine());
  if (!request || window.top !== window || auth?.status !== "signedIn" || auth.session?.deviceState !== "trusted") {
    return <main className="public-page web-grant"><p role="alert">This sign-in request is invalid. Start again from Orbyn Compute.</p></main>;
  }
  const { redirect, state, challenge } = request;
  const { services, session } = auth;
  async function approve() {
    if (submitting.current || services.tokens.getSession() !== session) return;
    submitting.current = true;
    setBusy(true);
    setFailed(false);
    const generation = services.tokens.getGeneration();
    try {
      const result = await services.api.authorizeCompute(redirect, challenge);
      if (services.tokens.getGeneration() !== generation || typeof result.code !== "string" ||
          !randomValue.test(result.code)) throw new Error();
      replace(redirect + "#" + new URLSearchParams({ code: result.code, state }));
    } catch {
      setFailed(true);
    } finally {
      // replace() also returns when the user stays to protect unsaved keys.
      // A retry must obtain a fresh one-use code.
      submitting.current = false;
      setBusy(false);
    }
  }
  return (
    <main className="public-page web-grant">
      {auth.keysInMemory && <MemoryOnlyGuard />}
      <section className="authcard">
        <h1 className="auth-title" data-page-title>Continue to Orbyn Compute?</h1>
        <p>Signed in as {session.email}</p>
        <p className="t3">Allow {new URL(redirect).host} to view your fleet, queue and job status for up to 15 minutes. It cannot control machines, change jobs or access device keys.</p>
        {failed && <p role="alert" className="err">Could not authorize Compute. Try again or cancel.</p>}
        <Button tone="primary" disabled={busy} onClick={() => void approve()}>Continue to Compute</Button>
        <Button disabled={busy}
          onClick={() => replace(redirect + "#" + new URLSearchParams({ error: "access_denied", state }))}>Cancel</Button>
      </section>
    </main>
  );
}
