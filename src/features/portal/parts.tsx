import type { ReactNode } from "react";
import { Link } from "../../state/router";

type ActionTone = "primary" | "secondary" | "quiet" | "danger";

/**
 * A router link in the native Button look. `LinkButton` takes a plain href and would need a full page load;
 * this keeps the router's in-app navigation, focus and aria-current behaviour.
 */
export function ActionLink({ to, tone = "quiet", small = true, icon, children }: { to: string; tone?: ActionTone; small?: boolean; icon?: ReactNode; children: ReactNode }) {
  return (
    <Link to={to} className={["btn", `btn-${tone}`, small ? "btn-small" : ""].filter(Boolean).join(" ")}>
      {icon}
      {children}
    </Link>
  );
}

/** A portal row: the label and its supporting line on the left, the action on the right (Account Designs `.srow`). */
export function PortalRow({ title, detail, children }: { title: ReactNode; detail: ReactNode; children?: ReactNode }) {
  return (
    <div className="srow portal-row">
      <div className="lab2">
        <b>{title}</b>
        <small>{detail}</small>
      </div>
      {children}
    </div>
  );
}

/** A titled block of portal rows (Account Designs `.bh` + `.srow` list). */
export function PortalSection({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <section className="portal-section">
      <div className="bh">
        <h2>{title}</h2>
      </div>
      <div className="portal-rows">{children}</div>
    </section>
  );
}
