import { AccountHeader } from "./ui/AccountHeader";
import { ApprovalLink } from "./features/account/ApprovalLink";
import { AuthProvider } from "./state/account";
import { RouterProvider } from "./state/router";
import type { AuthServices } from "./state/services/auth";
import { UiProvider } from "./ui/ToastProvider";
import { AuthGate } from "./features/account";
import { configuredEngine } from "./lib/engine";
import { ComputeConsent, computeRequest } from "./features/account/ComputeConsent";
import { AccountPortal } from "./features/portal";

export function App({ auth }: { auth: AuthServices | null }) {
  const url = new URL(window.location.href);
  const authorize = url.pathname === "/sign-in" && url.searchParams.has("client_id");
  if (authorize && (window.top !== window || !computeRequest(url, configuredEngine()))) {
    return <div className="account-journey">
      <AccountHeader />
      <main className="public-page"><p role="alert">This sign-in request is invalid. Start again from Orbyn Compute.</p></main>
    </div>;
  }
  return (
    <RouterProvider>
      <UiProvider>
        <AuthProvider services={auth}>
          <div className="account-journey">
            <AccountHeader />
            <ApprovalLink>
              <AuthGate>{authorize ? <ComputeConsent /> : <AccountPortal />}</AuthGate>
            </ApprovalLink>
          </div>
        </AuthProvider>
      </UiProvider>
    </RouterProvider>
  );
}
