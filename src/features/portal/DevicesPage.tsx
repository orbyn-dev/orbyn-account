import { useState } from "react";
import { Link } from "../../state/router";
import { SessionHistory } from "./Access";
import { PageHeader } from "../../ui/primitives/EmptyState";
import { DevicesManager } from "../account";

/** Trusted devices management page at `/devices`. */
export function DevicesPage() {
  const [revision, setRevision] = useState(0);
  return (
    <>
      <PageHeader title="Devices" />
      <p>Review where you’re signed in before removing a device.</p>
      <div className="pad" style={{ maxWidth: "var(--sp-760)" }}>
        <DevicesManager onRemoved={() => setRevision((n) => n + 1)} />
        <SessionHistory key={revision} />
        <div className="journey-row">
          <div><strong>Encrypted data</strong><p>Device approval alone doesn’t confirm that data can sync.</p></div>
          <Link className="ghost" to="/encrypted-data">Check sync</Link>
        </div>
      </div>
    </>
  );
}
