import { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "../../ui/primitives/Dialog";
import { Icon } from "../../ui/primitives/Icon";
import { Toast } from "../../ui/primitives/Toast";
import { Link, useRouter } from "../../state/router";
import { useAuth } from "../../state/account";
import { DeletionBanner } from "../account";
import { ProtectionOverview } from "./ProtectionOverview";
import { TwoFactorPage } from "./TwoFactorPage";
import { DevicesPage } from "./DevicesPage";
import { DeleteAccountPage } from "./DeleteAccountPage";
import { EncryptedData, LinkedApps, Overview } from "./Access";

export const PROTECTION_PATH = "/protection";
export const TWO_FACTOR_PATH = "/protection/two-factor";
export const DEVICES_PATH = "/devices";
export const DELETE_ACCOUNT_PATH = "/delete-account";

const pages = [
  ["/", "Overview", "home", Overview],
  [DEVICES_PATH, "Devices", "laptop", DevicesPage],
  ["/apps", "Linked apps", "list", LinkedApps],
  [PROTECTION_PATH, "Protection", "shield", ProtectionOverview],
  [DELETE_ACCOUNT_PATH, "Delete account", "alert", DeleteAccountPage],
] as const;

/** The account portal: the native shell (account identity, page navigation, sign out) around the current page. */
export function AccountPortal() {
  const auth = useAuth()!;
  const { path } = useRouter();
  const [confirm, setConfirm] = useState(false);
  const main = useRef<HTMLElement>(null);
  const route = path.replace(/\/+$/, "") || "/";
  const active = route === TWO_FACTOR_PATH ? PROTECTION_PATH : route === "/encrypted-data" ? DEVICES_PATH : route;
  const page = pages.find(([url]) => url === active) ?? pages[0];
  const Page = route === TWO_FACTOR_PATH ? TwoFactorPage : route === "/encrypted-data" ? EncryptedData : page[3];
  const email = auth.session?.email ?? "";
  const initial = email.trim().charAt(0).toUpperCase() || "?";

  useEffect(() => {
    const heading = main.current?.querySelector("h1");
    if (heading) {
      document.title = `${heading.textContent} · Orbyn Account`;
      heading.tabIndex = -1;
      heading.setAttribute("data-page-title", "");
      heading.focus();
    }
  }, [route]);

  return (
    <div className="portal-shell">
      <aside className="portal-side" aria-label="Account">
        <div className="portal-id">
          <span className="avatar portal-avatar" aria-hidden="true">{initial}</span>
          <div className="portal-id-text">
            <b>{email}</b>
            <small>Orbyn account</small>
          </div>
        </div>
        <nav className="portal-nav" aria-label="Account pages">
          {pages.map(([url, label, icon]) => (
            <Link key={url} to={url} className={page[0] === url ? "portal-nav-row on" : "portal-nav-row"} aria-current={page[0] === url ? "page" : undefined}>
              <Icon name={icon} />{label}
            </Link>
          ))}
          <div className="portal-nav-end">
            <button type="button" className="portal-nav-row portal-signout" onClick={() => setConfirm(true)}>
              <Icon name="left" />Sign out
            </button>
          </div>
        </nav>
      </aside>
      <main id="content" ref={main} className="portal-main" key={auth.session?.accountId}>
        <DeletionBanner />
        <Page />
      </main>
      {confirm && (
        <ConfirmDialog
          className="portal-dialog"
          title="Sign out of this browser?"
          confirmLabel="Sign out"
          cancelFocus
          onClose={() => setConfirm(false)}
          onConfirm={async () => {
            await auth.signOut({ keepDevice: true });
          }}
        >
          <p>Make sure your changes have synced before leaving. Other devices will stay signed in.</p>
        </ConfirmDialog>
      )}
      <Toast />
    </div>
  );
}
