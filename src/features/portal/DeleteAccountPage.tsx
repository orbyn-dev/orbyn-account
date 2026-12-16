import { PageHeader } from "../../ui/primitives/EmptyState";
import { DeleteAccountRow } from "../account";

/** Account deletion and grace-period cancellation page at `/delete-account`. */
export function DeleteAccountPage() {
  return (
    <div className="portal-page">
      <PageHeader title="Delete account" sub="Applies to every Orbyn app" />
      <div className="pad portal-pad">
        <DeleteAccountRow />
      </div>
    </div>
  );
}
