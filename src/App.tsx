import { AuthProvider } from "./state/account";
import { RouterProvider } from "./state/router";
import type { AuthServices } from "./state/services/auth";
import { UiProvider } from "./ui/ToastProvider";
import { AuthGate } from "./features/account";
import { AccountPortal } from "./features/portal";

export function App({ auth }: { auth: AuthServices | null }) {
  return (
    <RouterProvider>
      <UiProvider>
        <AuthProvider services={auth}>
          <AuthGate>
            <AccountPortal />
          </AuthGate>
        </AuthProvider>
      </UiProvider>
    </RouterProvider>
  );
}
