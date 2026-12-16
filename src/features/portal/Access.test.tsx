import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../../App";
import { ApiFailure } from "../../core/account/errors";
import { createRig } from "../../testing/authRig";

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  window.history.replaceState(null, "", "/");
});

const grant = {
  id: "grant-1", client_id: "compute-web", origin: "https://compute-staging.orbyn.dev",
  scope: "compute:read", expires_at: "2030-01-01T12:30:00Z", device_id: "browser",
};

async function linkedApps() {
  window.history.replaceState(null, "", "/apps");
  const { a } = await createRig();
  const read = vi.spyOn(a.services.api, "accountAccess").mockResolvedValue({ grants: [grant], sessions: [] });
  const revoke = vi.spyOn(a.services.api, "revokeGrant").mockResolvedValue();
  render(<App auth={a.services} />);
  await userEvent.click(await screen.findByRole("button", { name: "Review access" }));
  expect(screen.getByText(grant.origin)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Revoke access" }));
  expect(revoke).not.toHaveBeenCalled();
  return { read, revoke };
}

it("shows staging and moves heading focus without claiming key receipt", async () => {
  vi.stubEnv("VITE_ENGINE_URL", "https://api-staging.orbyn.dev");
  const { a } = await createRig();
  render(<App auth={a.services} />);
  await waitFor(() => expect(screen.getByRole("heading", { name: "Account" })).toHaveFocus());
  expect(screen.getByText("Staging")).toBeVisible();
  await userEvent.click(screen.getByRole("link", { name: "Check sync" }));
  await waitFor(() => expect(screen.getByRole("heading", { name: "Encrypted data" })).toHaveFocus());
  expect(screen.getByText(/Sync status unknown/)).toBeVisible();
  expect(screen.queryByText(/Sync ready/)).toBeNull();
});

it("Escape closes the grant dialog without revoking and returns focus to the Review access button", async () => {
  window.history.replaceState(null, "", "/apps");
  const { a } = await createRig();
  vi.spyOn(a.services.api, "accountAccess").mockResolvedValue({ grants: [grant], sessions: [] });
  const revoke = vi.spyOn(a.services.api, "revokeGrant").mockResolvedValue();
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetParent");
    // jsdom has no layout: give connected elements an offsetParent so the dialog's real focus-return path runs.
    Object.defineProperty(HTMLElement.prototype, "offsetParent", { configurable: true, get(this: HTMLElement) { return this.isConnected ? document.body : null; } });
    try {
    render(<App auth={a.services} />);
    // Let the route's heading focus run before the click, so the dialog captures the button as its opener.
    await waitFor(() => expect(screen.getByRole("heading", { name: "Linked apps" })).toHaveFocus());
    const trigger = await screen.findByRole("button", { name: "Review access" });
    await userEvent.click(trigger);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(within(dialog).getByText(grant.origin)).toBeVisible();
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(revoke).not.toHaveBeenCalled();
    await waitFor(() => expect(trigger).toHaveFocus());
    } finally {
      if (original) Object.defineProperty(HTMLElement.prototype, "offsetParent", original);
      else delete (HTMLElement.prototype as unknown as { offsetParent?: unknown }).offsetParent;
    }
});

it("revokes only the selected grant and reloads access from Engine", async () => {
  const { read, revoke } = await linkedApps();
  read.mockResolvedValue({ grants: [{ ...grant, id: "other" }], sessions: [] });
  await userEvent.click(screen.getByRole("button", { name: "Revoke access" }));
  expect(revoke).toHaveBeenCalledExactlyOnceWith(grant.id);
  expect(await screen.findByText(/Access revoked for Compute web/)).toBeVisible();
  expect(await screen.findByRole("button", { name: "Review access" })).toBeVisible();
  expect(read).toHaveBeenCalledTimes(2);
});

it("keeps a grant visible if Engine pauses changes for scheduled deletion", async () => {
  const { revoke } = await linkedApps();
  revoke.mockRejectedValue(new ApiFailure("deletion_scheduled", 409, "paused"));
  await userEvent.click(screen.getByRole("button", { name: "Revoke access" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/Cancel scheduled deletion/);
  expect(screen.queryByText(/Access revoked/)).toBeNull();
});

it("requires identity confirmation when Engine requests it", async () => {
  const { revoke } = await linkedApps();
  revoke.mockRejectedValue(new ApiFailure("reauthentication_required", 401, "reauth"));
  await userEvent.click(screen.getByRole("button", { name: "Revoke access" }));
  expect(await screen.findByLabelText("Password")).toBeVisible();
  await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
  expect(revoke).toHaveBeenCalledTimes(1);
});

it("distinguishes unsupported access reads from an empty list and retries", async () => {
  window.history.replaceState(null, "", "/apps");
  const { a } = await createRig();
  vi.spyOn(a.services.api, "accountAccess").mockRejectedValueOnce(new ApiFailure("not_found", 404, "missing"))
    .mockResolvedValue({ grants: [], sessions: [] });
  render(<App auth={a.services} />);
  expect(await screen.findByRole("alert")).toHaveTextContent(/needs an update/);
  expect(screen.queryByText("No active grants.")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("No active grants.")).toBeVisible();
});

it("lists last activity from session evidence, separate from enrolled devices", async () => {
  window.history.replaceState(null, "", "/devices");
  const { a } = await createRig();
  vi.spyOn(a.services.api, "accountAccess").mockResolvedValue({ grants: [], sessions: [
    { id: "this", current: true, device_id: a.session.deviceId, last_seen_at: "2026-11-01T00:00:00Z", expires_at: grant.expires_at },
  ] });
  render(<App auth={a.services} />);
  const sessions = await screen.findByRole("region", { name: "Active sessions" });
  expect(await within(sessions).findByText("This browser")).toBeVisible();
  expect(within(sessions).getByText(/Last active/)).toHaveTextContent(/Expires/);
});

it("dismisses a stale grant on resume without revoking it", async () => {
  const { read, revoke } = await linkedApps();
  read.mockResolvedValue({ grants: [], sessions: [] });
  window.dispatchEvent(new Event("pageshow"));
  expect(await screen.findByText("No active grants.")).toBeVisible();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(revoke).not.toHaveBeenCalled();
});

it("rechecks an expiring grant and ignores an expired record in the reply", async () => {
  window.history.replaceState(null, "", "/apps");
  const { a } = await createRig();
  const expires = Date.now() + 300;
  const read = vi.spyOn(a.services.api, "accountAccess").mockResolvedValue({
    grants: [{ ...grant, expires_at: new Date(expires).toISOString() }], sessions: [],
  });
  render(<App auth={a.services} />);
  await userEvent.click(await screen.findByRole("button", { name: "Review access" }));
  expect(await screen.findByText("No active grants.")).toBeVisible();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(read).toHaveBeenCalledTimes(2);
});

it("refreshes active sessions immediately after a successful device removal", async () => {
  window.history.replaceState(null, "", "/devices");
  const { a, d } = await createRig({ newDeviceState: "trusted" });
  const read = vi.spyOn(a.services.api, "accountAccess").mockResolvedValueOnce({ grants: [], sessions: [
    { id: "other", current: false, device_id: d.device.id, last_seen_at: "2026-11-01T00:00:00Z", expires_at: grant.expires_at },
  ] }).mockResolvedValue({ grants: [], sessions: [] });
  render(<App auth={a.services} />);
  expect(await screen.findByText(/Last active/)).toBeVisible();
  await userEvent.click(await screen.findByRole("button", { name: "Remove Phone" }));
  await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  expect(screen.queryByText(/Last active/)).toBeNull();
});
