import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../../App";
import { createRig } from "../../testing/authRig";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

async function profiles() {
  window.history.replaceState(null, "", "/devices");
  const rig = await createRig();
  rig.engine.accounts.get(rig.a.session.email)!.devices.push({
    ...rig.d.device, id: crypto.randomUUID(), name: "Compute Mac", platform: "macos",
  });
  return rig;
}

it("offers approval only in the trusted browser profile", async () => {
  const { a, d } = await profiles();
  const trusted = render(<App auth={a.services} />);
  expect(await screen.findByRole("button", { name: "Approve Compute Mac" })).toBeEnabled();
  trusted.unmount();
  render(<App auth={d.services} />);
  expect(await screen.findByText(/browser profile you used to sign up/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Approve Compute Mac/ })).not.toBeInTheDocument();
});

it("explains a failed verification and retries before offering approval", async () => {
  const { a, counts } = await profiles();
  vi.spyOn(a.services.engine, "run").mockRejectedValueOnce(new Error("offline"));
  render(<App auth={a.services} />);
  expect(await screen.findByText(/couldn’t verify the device list/i)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Approve Compute Mac/ })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Retry verification" }));
  expect(await screen.findByRole("button", { name: "Approve Compute Mac" })).toBeEnabled();
  expect(counts.sign).toBe(0);
});
