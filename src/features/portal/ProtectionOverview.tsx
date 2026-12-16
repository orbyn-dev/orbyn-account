import { useEffect, useState } from "react";
import { PageHeader } from "../../ui/primitives/EmptyState";
import { useRouter } from "../../state/router";
import { useAuth } from "../../state/account";
import { ProtectionSettings } from "../account";
import { DEVICES_PATH, TWO_FACTOR_PATH } from "./AccountPortal";
import { ActionLink } from "./parts";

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
    <div className="portal-page">
      <PageHeader title="Protection" sub="Applies to every Orbyn app" />
      <div className="pad portal-pad">
        <ProtectionSettings onReviewDevices={() => navigate(DEVICES_PATH)} />
        <div className="portal-rows portal-rows-joined">
          <div className="srow portal-row">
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
              <ActionLink to={TWO_FACTOR_PATH} tone={twoFactor ? "quiet" : "primary"}>{twoFactor ? "Manage" : "Set up"}</ActionLink>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
