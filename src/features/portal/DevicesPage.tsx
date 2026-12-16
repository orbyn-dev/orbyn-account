import { useState } from "react";
import { Icon } from "../../ui/primitives/Icon";
import { PageHeader } from "../../ui/primitives/EmptyState";
import { DevicesManager } from "../account";
import { SessionHistory } from "./Access";
import { ActionLink, PortalRow } from "./parts";

/** Trusted devices management page at `/devices`. */
export function DevicesPage() {
  const [revision, setRevision] = useState(0);
  return (
    <div className="portal-page">
      <PageHeader title="Devices" sub="Review where you’re signed in before removing a device." />
      <div className="pad portal-pad">
        <DevicesManager onRemoved={() => setRevision((n) => n + 1)} />
        <div className="banner portal-hint">
          <Icon name="info" small />
          <span>Removing a device signs it out at once. It can’t open your Orbyn data until you approve it again.</span>
        </div>
        <SessionHistory key={revision} />
        <PortalRow title="Encrypted data" detail="Device approval alone doesn’t confirm that data can sync.">
          <ActionLink to="/encrypted-data">Check sync</ActionLink>
        </PortalRow>
      </div>
    </div>
  );
}
