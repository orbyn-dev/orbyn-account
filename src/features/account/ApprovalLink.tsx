import { createContext, useEffect, useState, type ReactNode } from "react";
import { useAuth } from "../../state/account";

export const RequestedDevice = createContext<string | null>(null);

/** The fragment is a navigation hint only. Never initiate an approval from a link. */
export function ApprovalLink({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const [target, setTarget] = useState(() => {
    const { pathname, hash } = window.location;
    if (pathname !== "/" || !hash.startsWith("#approve-device=")) return null;
    return /^#approve-device=([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.exec(hash)?.[1]?.toLowerCase() ?? "";
  });
  useEffect(() => {
    if (target === null) return;
    if (window.location.hash.startsWith("#approve-device=")) {
      window.history.replaceState(null, "", target ? "/devices" : "/");
      window.dispatchEvent(new PopStateEvent("popstate"));
    }
    const tokens = auth?.services.tokens;
    return tokens?.subscribe(() => {
      if (!tokens.getSession()) setTarget(null);
    });
  }, [auth?.services, target]);
  return (
    <RequestedDevice.Provider value={target}>
      {target === "" && <p role="alert">This device link is invalid. Open Devices in your trusted browser.</p>}
      {target && auth?.status === "landing" && <p role="status">Sign in with the trusted browser profile you used to sign up to review this device.</p>}
      {target && auth?.status === "pending" && <p role="status">This link needs a trusted browser. Open the email in your original signup profile.</p>}
      {children}
    </RequestedDevice.Provider>
  );
}
