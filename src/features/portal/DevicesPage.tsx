import { PageHeader } from "../../ui/primitives/EmptyState";
import { DevicesManager } from "../account";

/** Trusted devices management page at `/devices`. */
export function DevicesPage() {
  return (
    <>
      <PageHeader title="Devices" />
      <div className="pad" style={{ maxWidth: "var(--sp-760)" }}>
        <DevicesManager />
      </div>
    </>
  );
}
