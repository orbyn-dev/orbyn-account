import { Icon } from "./primitives/Icon";
import { Button } from "./primitives/controls";
import type { IconName } from "./primitives/icons";

/** The Planned label (a feature the designs show that does not exist yet) and its quiet "Not available yet." */
export function Planned() {
  return <span className="st planned"><span className="sd" />Planned</span>;
}

/** "Not available yet.", in the one colour every Planned note uses (`--planned-text`). */
export function NotAvailable() {
  return <span className="planned-note">Not available yet.</span>;
}

/** A dimmed passkey button: drawn by the designs, not available yet, so it does nothing. */
export function PasskeyButton({ label, icon = "key" }: { label: string; icon?: IconName }) {
  return (
    <Button tone="secondary" className="passkey-planned" disabled aria-disabled="true" icon={<Icon name={icon} small />}>
      {label} <Planned /> <NotAvailable />
    </Button>
  );
}
