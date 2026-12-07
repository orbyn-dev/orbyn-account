import { useEffect, useState } from "react";
import { PageHeader } from "../../ui/primitives/EmptyState";
import { Link, useRouter } from "../../state/router";
import { useAuth } from "../../state/account";
import { ProtectionSettings } from "../account";
import { DEVICES_PATH, TWO_FACTOR_PATH } from "./AccountPortal";

/**
 * Protection overview on the account portal: live verified Data protection via `ProtectionSettings`
 * and Two-factor sign-in with its state from the engine and a link to `/protection/two-factor`.
 */
export function ProtectionOverview() {
  const auth = useAuth()!;
  const { navigate } = useRouter();
  /** `null` until the engine says; `"error"` if it could not. */
  const [twoFactor, setTwoFactor] = useState<boolean | null | "error">(null);

  useEffect(() => {
    let live = true;
    void auth.services.api.currentDevice().then(
      (d) => live && setTwoFactor(d.totp_enabled),
      () => live && setTwoFactor("error"),
    );
    return () => {
      live = false;
    };
  }, [auth.services]);

  return (
    <>
      <PageHeader title="Protection" sub="Applies to every Orbyn app" />
      <div className="pad" style={{ maxWidth: "var(--sp-760)" }}>
        <ProtectionSettings onReviewDevices={() => navigate(DEVICES_PATH)} />
        <div className="bh"><b>Two-factor sign-in</b><span></span></div>
        <div className="srow">
          <div className="lab2">
            <b>Two-factor sign-in</b>
            <small>
              {twoFactor === true
                ? "On · authenticator app"
                : twoFactor === false
                  ? "Off · ask for a code from an authenticator app when you sign in on a new device"
                  : twoFactor === "error"
                    ? "Couldn’t check whether two-factor is on. Try again in a moment."
                    : "Checking…"}
            </small>
          </div>
          {typeof twoFactor === "boolean" && (
            <Link to={TWO_FACTOR_PATH} className={twoFactor ? "ghost sm" : "btn sm"}>{twoFactor ? "Manage" : "Set up"}</Link>
          )}
        </div>
      </div>
    </>
  );
}
