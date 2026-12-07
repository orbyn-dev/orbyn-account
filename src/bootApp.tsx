import { StrictMode } from "react";
import type { Root } from "react-dom/client";
import { App } from "./App";
import { cryptoLoad, ensureRealAuthCrypto } from "./state/crypto";
import { SignInUnavailable } from "./core/account/authCrypto";
import { createAuthServices } from "./state/services/auth";

/** Starts the Orbyn Account portal. Loaded only for portal/auth pages, never for isolated email-callback pages. */
export function bootApp(root: Root): void {
  const auth = createAuthServices({
    ensureCrypto: async () => {
      await ensureRealAuthCrypto();
      if (cryptoLoad.get() === "failed") throw new SignInUnavailable();
    },
  });
  root.render(
    <StrictMode>
      <App auth={auth} />
    </StrictMode>,
  );
}
