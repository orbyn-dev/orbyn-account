import { useEffect, useRef, useState } from "react";
import { Icon } from "../../ui/primitives/Icon";
import { Modal } from "../../ui/primitives/Modal";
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

export function AccountPortal() {
  const auth = useAuth()!;
  const { path } = useRouter();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const main = useRef<HTMLElement>(null);
  const route = path.replace(/\/+$/, "") || "/";
  const active = route === TWO_FACTOR_PATH ? PROTECTION_PATH : route === "/encrypted-data" ? DEVICES_PATH : route;
  const page = pages.find(([url]) => url === active) ?? pages[0];
  const Page = route === TWO_FACTOR_PATH ? TwoFactorPage : route === "/encrypted-data" ? EncryptedData : page[3];

  useEffect(() => {
    const heading = main.current?.querySelector("h1");
    if (heading) {
      document.title = `${heading.textContent} · Orbyn Account`;
      heading.tabIndex = -1;
      heading.focus();
    }
  }, [route]);

  return (
    <div className="journey-shell">
      <aside aria-label="Account">
        <nav aria-label="Account pages">
          {pages.map(([url, label, icon]) => (
            <Link key={url} to={url} className={page[0] === url ? "on" : ""} aria-current={page[0] === url ? "page" : undefined}>
              <Icon name={icon} />{label}
            </Link>
          ))}
          <button type="button" onClick={() => setConfirm(true)}><Icon name="left" />Sign out</button>
        </nav>
      </aside>
      <main id="content" ref={main} className="journey-main" key={auth.session?.accountId}>
        <DeletionBanner />
        <Page />
      </main>
      {confirm && <Modal label="Sign out of this browser?" onClose={() => { if (!busy) setConfirm(false); }}>
        <h2>Sign out of this browser?</h2>
        <p>Make sure your changes have synced before leaving. Other devices will stay signed in.</p>
        <div className="dialog-actions">
          <button className="ghost" disabled={busy} onClick={() => setConfirm(false)}>Cancel</button>
          <button className="btn" disabled={busy} onClick={() => {
            setBusy(true);
            void auth.signOut({ keepDevice: true }).finally(() => { setBusy(false); setConfirm(false); });
          }}>Sign out</button>
        </div>
      </Modal>}
      <Toast />
    </div>
  );
}
