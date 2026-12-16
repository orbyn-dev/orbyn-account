import { useEffect, useRef } from "react";
import type { DeletedAccount } from "../../data/account/deletedAccount";
import { deletionDay } from "../../state/deletionNotice";
import type { AuthServices } from "../../state/services/auth";
import { forgetProtectionNotice } from "../../state/protectionNotice";
import { Icon } from "../../ui/primitives/Icon";
import { Button } from "../../ui/primitives/controls";
import { fileSize } from "../../lib/fileSize";
import { useHeadingFocus } from "./useHeadingFocus";
export { fileSize };

async function forgetDeviceOf(services: AuthServices, accountId: string): Promise<void> {
  await services.engine.exclusive(async () => {
    const identity = await services.keys.loadIdentity();
    if (identity && identity.accountId === accountId) await services.keys.clearDevice();
  });
}

/**
 * Shown once the engine has said the account was deleted. Clears any leftover device keys for that account
 * and lets the person sign in to another account or create a new one.
 */
export function DeletedAccountScreen({ account, services, onLeave }: { account: DeletedAccount; services: AuthServices; onLeave: (to: "signup" | "signin") => void }) {
  const day = deletionDay(account.deletedAt);
  const main = useRef<HTMLElement>(null);
  // The deletion succeeded: move focus to the new heading so it is announced.
  useHeadingFocus(main, account.accountId);

  useEffect(() => {
    forgetProtectionNotice(account.accountId);
    void forgetDeviceOf(services, account.accountId).catch(() => undefined);
  }, [services, account.accountId]);

  return (
    <main ref={main} className="public-page" id="content" tabIndex={-1}>
      <div className="authcard keys-card" role="status" aria-label="Account deleted">
        <span className="pv-ok"><Icon name="check2" size={22} /></span>
        <h1 className="keys-title" data-page-title>This account was deleted</h1>
        <span className="t2">{account.email} was deleted on {day}. Its data on Orbyn’s servers is gone and can’t be restored.</span>
        <div className="pv-stack">
          <Button tone="primary" className="lg" onClick={() => onLeave("signup")}>Create a new account</Button>
          <Button className="lg" onClick={() => onLeave("signin")}>Sign in to another account</Button>
        </div>
      </div>
    </main>
  );
}

/** Shown briefly while checking whether an expired session belonged to a deleted account. */
export function CheckingAccount() {
  return (
    <main className="public-page" id="content" tabIndex={-1}>
      <div className="authcard keys-card" role="status" aria-label="Checking your account">
        <span className="t2">Checking your account…</span>
      </div>
    </main>
  );
}
