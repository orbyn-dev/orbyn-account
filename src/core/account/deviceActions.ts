import type { CurrentDevice } from "../../generated/CurrentDevice";

// Engine's optional v1 extension postdates the pinned WASM bindings. It describes
// available actions only. Enrollment always comes from the matching device row.
export type DeviceActions = {
  code: "legacy" | "approve" | "status_only" | "unavailable";
  link: boolean;
  pairing: boolean;
};

const legacy: DeviceActions = { code: "legacy", link: true, pairing: true };
const unavailable: DeviceActions = { code: "unavailable", link: false, pairing: false };

export function deviceActions(current: CurrentDevice): DeviceActions {
  if (!("capabilities" in current)) return legacy;
  const value = current.capabilities;
  if (!value || typeof value !== "object" || !("version" in value) || value.version !== 1 ||
      !("email_code" in value) || !("email_link" in value) || !("signed_pairing" in value)) return unavailable;
  const { email_code: code, email_link: link, signed_pairing: pairing } = value;
  if ((code !== "approve" && code !== "status_only" && code !== "unavailable") ||
      typeof link !== "boolean" || typeof pairing !== "boolean") return unavailable;
  return { code, link, pairing };
}
