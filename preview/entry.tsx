import { createRoot } from "react-dom/client";
import "@fontsource-variable/geist/wght.css";
import "@fontsource/jetbrains-mono/400.css";
import "../src/styles/tokens.css";
import "../src/styles/app.css";
import "../src/styles/journey.css";
import "../src/styles/portal.css";
import { App } from "../src/App";
import { createRig } from "../src/testing/authRig";
import { applyChoice } from "../src/ui/theme";

const params = new URLSearchParams(location.search);
window.history.replaceState(null, "", params.get("route") ?? "/");
applyChoice((params.get("theme") ?? "light") as "light" | "dark" | "dim");
const rig = await createRig();
const account = rig.engine.accounts.get("a@b.co")!;
if (params.get("state") === "twofactor") account.totp = { enabled: true, recovery: ["RECOV-00001"] };
if (params.get("state") === "grants") {
  const grant = { id: "grant-1", client_id: "compute-web", origin: "https://compute-staging.orbyn.dev", scope: "compute:read", expires_at: "2030-01-01T12:30:00Z", device_id: "00000000-0000-4000-8000-0000000000a2" };
  const api = rig.a.services.api as unknown as Record<string, unknown>;
  api.accountAccess = async () => ({ grants: [grant], sessions: [] });
}
createRoot(document.getElementById("root")!).render(<App auth={rig.a.services} />);
