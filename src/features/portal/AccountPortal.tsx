import { useEffect, useState, type ReactNode } from "react";
import { Icon } from "../../ui/primitives/Icon";
import { Toast } from "../../ui/primitives/Toast";
import { Link, useRouter } from "../../state/router";
import { useAuth } from "../../state/account";
import { DeletionBanner } from "../account";
import { ProtectionOverview } from "./ProtectionOverview";
import { TwoFactorPage } from "./TwoFactorPage";
import { DevicesPage } from "./DevicesPage";
import { DeleteAccountPage } from "./DeleteAccountPage";

export const PROTECTION_PATH = "/protection";
export const TWO_FACTOR_PATH = "/protection/two-factor";
export const DEVICES_PATH = "/devices";
export const DELETE_ACCOUNT_PATH = "/delete-account";

function pageFor(path: string): { title: string; content: ReactNode } {
  const clean = path.replace(/\/+$/, "") || "/";
  if (clean === TWO_FACTOR_PATH) return { title: "Two-factor sign-in · Orbyn Account", content: <TwoFactorPage /> };
  if (clean === DEVICES_PATH) return { title: "Devices · Orbyn Account", content: <DevicesPage /> };
  if (clean === DELETE_ACCOUNT_PATH) return { title: "Delete account · Orbyn Account", content: <DeleteAccountPage /> };
  return { title: "Protection · Orbyn Account", content: <ProtectionOverview /> };
}

/**
 * The Orbyn Account portal shell: who is signed in, the built pages (Protection, Devices, Delete account),
 * and Sign out. Planned sections (Overview, Recovery, Connected apps, Plan and billing, Activity) remain
 * unlisted until built.
 */
export function AccountPortal() {
  const auth = useAuth();
  const { path } = useRouter();
  const email = auth?.session?.email ?? "";
  const [signingOut, setSigningOut] = useState(false);
  const { title, content } = pageFor(path);

  useEffect(() => {
    document.title = title;
  }, [title]);

  return (
    <div className="app account-site" style={{ ["--side-w" as string]: "var(--sp-224)" }}>
      <aside className="side" aria-label="Account">
        <div className="acct-id">
          <span className="avatar" aria-hidden="true">{email.charAt(0).toUpperCase()}</span>
          <div>
            <b>{email}</b>
            <small className="t3">Orbyn account</small>
          </div>
        </div>
        <nav aria-label="Account pages" className="primary">
          <Link to={PROTECTION_PATH} className="nav">
            <Icon name="shield" />
            <span className="lbl">Protection</span>
          </Link>
          <Link to={DEVICES_PATH} className="nav">
            <Icon name="laptop" />
            <span className="lbl">Devices</span>
          </Link>
          <Link to={DELETE_ACCOUNT_PATH} className="nav">
            <Icon name="alert" />
            <span className="lbl">Delete account</span>
          </Link>
          <button
            type="button"
            className="nav bottom"
            disabled={signingOut}
            onClick={() => {
              setSigningOut(true);
              void auth?.signOut({ keepDevice: true }).finally(() => setSigningOut(false));
            }}
          >
            <Icon name="x" />
            <span className="lbl">Sign out</span>
          </button>
        </nav>
      </aside>
      <main id="content" tabIndex={-1} className="sheet">
        <DeletionBanner />
        <div className="sheet-main">{content}</div>
      </main>
      <Toast />
    </div>
  );
}
