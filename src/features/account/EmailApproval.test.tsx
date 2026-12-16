import type { DeviceCapabilities } from "../../generated/DeviceCapabilities";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../../App";
import { ApiFailure } from "../../core/account/errors";
import { createAuthApi } from "../../data/remote/auth";
import { createRig } from "../../testing/authRig";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

it("posts both methods and the code with the session, keeping credentials out of URLs and redirects", async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.json({ email: "a@example.test", trusted_devices: 2 }));
  const api = createAuthApi({ baseUrl: "https://example.test", fetch: send, token: () => "fixture", onUnauthorized: vi.fn() });
  const signal = new AbortController().signal;
  await api.sendApprovalEmail("link", signal);
  await api.sendApprovalEmail("code", signal);
  await api.verifyApprovalEmail("01234567", signal);
  const path = "https://example.test/v1/devices/approval-email";
  expect(send.mock.calls.map(([url, init]) => [url, init?.body])).toEqual([
    [path, '{"method":"link"}'], [path, '{"method":"code"}'], [path + "/verify", '{"code":"01234567"}'],
  ]);
  for (const [, init] of send.mock.calls) expect(init).toMatchObject({
    method: "POST", headers: { authorization: "Bearer fixture" }, cache: "no-store", redirect: "error",
  });
});

it("approves the device and enters the account after verifying the 8-digit email code", async () => {
  const { d, counts } = await createRig();
  const send = vi.spyOn(d.services.api, "sendApprovalEmail").mockResolvedValue(undefined);
  const verify = vi.spyOn(d.services.api, "verifyApprovalEmail").mockImplementation(async () => {
    d.device.state = "trusted";
    return { email: d.session.email, trusted_devices: 3 };
  });
  render(<App auth={d.services} />);
  expect(screen.queryByText(/Neither approves/i)).toBeNull();
  await userEvent.click(await screen.findByText("Email an 8-digit code"));
  expect(send).toHaveBeenCalledWith("code", expect.any(AbortSignal));
  expect(screen.getByText("Email a link to Devices")).toBeDisabled();
  const input = screen.getByLabelText("8-digit email code");
  await userEvent.type(input, "012345");
  expect(screen.getByText("Verify and approve")).toBeDisabled();
  await userEvent.type(input, "67");
  expect(screen.getByText("Verify and approve")).toBeEnabled();
  await userEvent.click(screen.getByText("Verify and approve"));
  expect(verify).toHaveBeenCalledWith("01234567", expect.any(AbortSignal));
  expect(await screen.findByRole("navigation", { name: "Account pages" })).toBeVisible();
  expect(d.services.tokens.getSession()?.deviceState).toBe("trusted");
  expect(screen.queryByRole("heading", { name: "Approve this device" })).toBeNull();
  expect(screen.queryByText(/Neither approves|still needs approval/i)).toBeNull();
  expect(counts.sign).toBe(0);
});

it("respects cooldown and hides server error details", async () => {
  const { d } = await createRig();
  vi.spyOn(d.services.api, "sendApprovalEmail").mockRejectedValue(new ApiFailure("too_many_attempts", 429, "sensitive"));
  render(<App auth={d.services} />);
  await userEvent.click(await screen.findByText("Email a link to Devices"));
  expect(await screen.findByText(/Too many attempts/)).toBeVisible();
  expect(screen.getByText("Email an 8-digit code")).toBeDisabled();
  expect(screen.queryByText("sensitive")).toBeNull();
});

it("ignores a late verification after a session change", async () => {
  const { d } = await createRig();
  vi.spyOn(d.services.api, "sendApprovalEmail").mockResolvedValue(undefined);
  type Summary = { email: string; trusted_devices: number };
  let resolve!: (value: Summary) => void;
  const reply = new Promise<Summary>((done) => { resolve = done; });
  vi.spyOn(d.services.api, "verifyApprovalEmail").mockReturnValue(reply);
  render(<App auth={d.services} />);
  await userEvent.click(await screen.findByText("Email an 8-digit code"));
  await userEvent.type(screen.getByLabelText("8-digit email code"), "01234567");
  await userEvent.click(screen.getByText("Verify and approve"));
  await act(async () => {
    await d.services.tokens.set({ ...d.session, expiresAt: "2031-01-01T00:00:00Z" });
    resolve({ email: d.session.email, trusted_devices: 7 });
  });
  expect(d.services.tokens.getSession()?.deviceState).toBe("pending");
  expect(screen.getByRole("heading", { name: "Approve this device" })).toBeVisible();
});

it("opens Devices for manual review and never signs from the email link", async () => {
  const { a, d, counts } = await createRig();
  window.history.replaceState(null, "", "/#approve-device=" + d.device.id);
  render(<App auth={a.services} />);
  expect(await screen.findByText(/Device from this link/)).toBeVisible();
  expect(window.location.pathname).toBe("/devices");
  expect(window.location.hash).toBe("");
  expect(counts.sign).toBe(0);
});

it("explains missing requests and untrusted profiles", async () => {
  const { a, d } = await createRig();
  window.history.replaceState(null, "", "/#approve-device=" + crypto.randomUUID());
  const first = render(<App auth={a.services} />);
  expect(await screen.findByText(/no longer pending/)).toBeVisible();
  first.unmount();
  window.history.replaceState(null, "", "/#approve-device=" + d.device.id);
  render(<App auth={d.services} />);
  expect(await screen.findByText(/link needs a trusted browser/)).toBeVisible();
});

it("keeps a legacy status-only email response pending", async () => {
  const { d } = await createRig();
  vi.spyOn(d.services.api, "sendApprovalEmail").mockResolvedValue(undefined);
  vi.spyOn(d.services.api, "verifyApprovalEmail").mockResolvedValue({ email: d.session.email, trusted_devices: 3 });
  render(<App auth={d.services} />);
  await userEvent.click(await screen.findByText("Email an 8-digit code"));
  await userEvent.type(screen.getByLabelText("8-digit email code"), "01234567");
  await userEvent.click(screen.getByText("Verify and approve"));
  expect(await screen.findByText(/Still waiting for approval/)).toBeVisible();
  expect(d.services.tokens.getSession()?.deviceState).toBe("pending");
});

it("recovers a lost email response from the current device without replay", async () => {
  const { d } = await createRig();
  vi.spyOn(d.services.api, "sendApprovalEmail").mockResolvedValue(undefined);
  const verify = vi.spyOn(d.services.api, "verifyApprovalEmail").mockImplementation(async () => {
    d.device.state = "trusted";
    throw new Error("lost");
  });
  render(<App auth={d.services} />);
  await userEvent.click(await screen.findByText("Email an 8-digit code"));
  await userEvent.type(screen.getByLabelText("8-digit email code"), "01234567");
  await userEvent.click(screen.getByText("Verify and approve"));
  expect(await screen.findByRole("navigation", { name: "Account pages" })).toBeVisible();
  expect(verify).toHaveBeenCalledTimes(1);
});

it("holds a saved grant behind retry until the server confirms the device", async () => {
  const { a } = await createRig();
  a.device.state = "pending";
  vi.spyOn(a.services.api, "currentDevice").mockRejectedValueOnce(new Error("offline"));
  const devices = vi.spyOn(a.services.api, "devices");
  render(<App auth={a.services} />);
  await userEvent.click(await screen.findByRole("button", { name: "Retry" }));
  expect(await screen.findByRole("heading", { name: "Approve this device" })).toBeVisible();
  expect(devices).not.toHaveBeenCalled();
  expect(a.services.tokens.getSession()?.deviceState).toBe("pending");
});

it("offers encrypted data connection for an enrolled peer without a signature", async () => {
  const { a, d, counts } = await createRig({ newDeviceState: "trusted" });
  window.history.replaceState(null, "", "/#approve-device=" + d.device.id);
  render(<App auth={a.services} />);
  expect(await screen.findByRole("button", { name: /Connect encrypted data with/ })).toBeEnabled();
  expect(counts.sign).toBe(0);
});

const v1 = { version: 1, email_code: "approve", email_link: true, signed_pairing: true } satisfies DeviceCapabilities;

async function withCapabilities(capabilities: unknown) {
  const rig = await createRig();
  for (const { services } of [rig.a, rig.d]) {
    const current = services.api.currentDevice;
    // Simulate untrusted wire data, including malformed and future capability versions.
    vi.spyOn(services.api, "currentDevice").mockImplementation(async () => ({
      ...await current(), capabilities: capabilities as DeviceCapabilities,
    }));
  }
  return rig;
}

it.each([
  ["unknown", { ...v1, version: 2 }],
  ["malformed", { ...v1, signed_pairing: "true" }],
  ["unavailable", { ...v1, email_code: "unavailable", email_link: false, signed_pairing: false }],
])("offers no unconfirmed actions with %s capabilities", async (_, capabilities) => {
  const { d } = await withCapabilities(capabilities);
  render(<App auth={d.services} />);
  expect(await screen.findByText(/no direct approval option/)).toBeVisible();
  expect(screen.queryByText("Email an 8-digit code")).toBeNull();
  expect(screen.queryByText("Email a link to Devices")).toBeNull();
  expect(screen.queryByText(/Waiting for a trusted device/)).toBeNull();
  expect(d.services.tokens.getSession()?.deviceState).toBe("pending");
});

it("keeps a status-only code separate from approval and hides unsupported links", async () => {
  const { d } = await withCapabilities({ ...v1, email_code: "status_only", email_link: false });
  vi.spyOn(d.services.api, "sendApprovalEmail").mockResolvedValue(undefined);
  vi.spyOn(d.services.api, "verifyApprovalEmail").mockResolvedValue({ email: d.session.email, trusted_devices: 5 });
  render(<App auth={d.services} />);
  await userEvent.click(await screen.findByText("Email an 8-digit code"));
  expect(screen.queryByText("Email a link to Devices")).toBeNull();
  expect(screen.queryByText("Verify and approve")).toBeNull();
  await userEvent.type(screen.getByLabelText("8-digit email code"), "01234567");
  await userEvent.click(screen.getByRole("button", { name: "Check account status" }));
  expect(await screen.findByText(/Still waiting for approval/)).toBeVisible();
  expect(d.services.tokens.getSession()?.deviceState).toBe("pending");
});

it.each([
  [400, "invalid_email_code", /incorrect or expired/],
  [410, "expired", /This code expired/],
] as const)("keeps typed digits during status retry and explains a %i code error", async (status, code, message) => {
  vi.stubEnv("VITE_DEVICE_RECOVERY", "true");
  try {
    const { d } = await withCapabilities(v1);
    vi.spyOn(d.services.api, "sendApprovalEmail").mockResolvedValue(undefined);
    const verify = vi.spyOn(d.services.api, "verifyApprovalEmail").mockRejectedValue(new ApiFailure(code, status, "expired"));
    render(<App auth={d.services} />);
    await userEvent.click(await screen.findByText("Email an 8-digit code"));
    const input = screen.getByLabelText("8-digit email code");
    await userEvent.type(input, "01234567");
    await userEvent.click(screen.getByText("Check device status"));
    expect(input).toHaveValue("01234567");
    expect(verify).not.toHaveBeenCalled();
    await userEvent.click(screen.getByText("Verify and approve"));
    expect(await screen.findByText(message)).toBeVisible();
    expect(d.services.tokens.getSession()?.deviceState).toBe("pending");
  } finally {
    vi.unstubAllEnvs();
  }
});

it("does not offer signed connections when the server disables pairing", async () => {
  const { a } = await withCapabilities({ ...v1, signed_pairing: false });
  window.history.replaceState(null, "", "/devices");
  render(<App auth={a.services} />);
  expect(await screen.findByText("Waiting for approval")).toBeVisible();
  expect(screen.queryByRole("button", { name: /^Approve / })).toBeNull();
  expect(screen.queryByText("Add a device")).toBeNull();
});

it("stops offering email actions when the device session is revoked", async () => {
  const { d, engine } = await withCapabilities(v1);
  render(<App auth={d.services} />);
  expect(await screen.findByText("Email an 8-digit code")).toBeVisible();
  expect(screen.queryByText("Check device status")).toBeNull();
  engine.sessions.delete(d.session.token);
  await screen.findByRole("button", { name: /Sign in/i });
  expect(d.services.tokens.getSession()).toBeNull();
  expect(screen.getByText(/browser’s access ended/)).toBeVisible();
  expect(screen.queryByText("Email an 8-digit code")).toBeNull();
});

it("accepts slow capability reads and forgets a disabled pairing dialog", async () => {
  const { a } = await createRig();
  const current = a.services.api.currentDevice;
  let enabled = true;
  vi.spyOn(a.services.api, "currentDevice").mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, a.services.poll.maxMs * 2));
    return { ...await current(), capabilities: { ...v1, signed_pairing: enabled } };
  });
  window.history.replaceState(null, "", "/devices");
  render(<App auth={a.services} />);
  await userEvent.click(await screen.findByRole("button", { name: "Add a device" }));
  expect(await screen.findByRole("dialog")).toBeVisible();
  enabled = false;
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  enabled = true;
  expect(await screen.findByRole("button", { name: "Add a device" })).toBeEnabled();
  expect(screen.queryByRole("dialog")).toBeNull();
});

const reference = "0123456789abcdefghijABCDEFGHIJ-_";

it.each(["code", "link"] as const)("only displays the current %s email reference while pending", async (method) => {
  const { d } = await createRig();
  vi.spyOn(d.services.api, "sendApprovalEmail").mockResolvedValue(reference);
  render(<App auth={d.services} />);
  await userEvent.click(await screen.findByText(method === "code" ? "Email an 8-digit code" : "Email a link to Devices"));
  expect(await screen.findByText(reference)).toBeVisible();
  expect(screen.getByText(/Never share your code/)).toBeVisible();
  expect(JSON.stringify(d.services.tokens.getSession())).not.toContain(reference);
  expect(window.location.href).not.toContain(reference);
  await act(async () => { await d.services.tokens.set({ ...d.session, expiresAt: "2031-01-01T00:00:00Z" }); });
  expect(screen.queryByText(reference)).toBeNull();
});

it("drops a late support reference from an earlier session", async () => {
  const { d } = await createRig();
  let finish!: (value: string) => void;
  const reply = new Promise<string>((resolve) => { finish = resolve; });
  vi.spyOn(d.services.api, "sendApprovalEmail").mockReturnValue(reply);
  render(<App auth={d.services} />);
  await userEvent.click(await screen.findByText("Email an 8-digit code"));
  await act(async () => {
    await d.services.tokens.set({ ...d.session, expiresAt: "2031-01-01T00:00:00Z" });
    finish(reference);
  });
  expect(screen.queryByText(reference)).toBeNull();
  expect(screen.queryByText("Check your email")).toBeNull();
});

it("reads only Engine’s optional 32-character base64url reference from a 204 response", async () => {
  for (const value of [reference, undefined, "a".repeat(31), "a".repeat(33), "a".repeat(31) + "+", "a".repeat(31) + "="]) {
    const headers = new Headers();
    if (value) headers.set("x-orbyn-support-reference", value);
    const api = createAuthApi({ fetch: async () => new Response(null, { status: 204, headers }), token: () => "fixture", onUnauthorized: vi.fn() });
    await expect(api.sendApprovalEmail("code", new AbortController().signal)).resolves.toBe(value === reference ? reference : undefined);
  }
});

it("clears a previous reference on resend and expires the replacement after 15 minutes", async () => {
  const { d } = await createRig();
  const replacement = "b".repeat(32);
  vi.spyOn(d.services.api, "sendApprovalEmail").mockResolvedValueOnce(reference).mockResolvedValueOnce(replacement);
  render(<App auth={d.services} />);
  const button = await screen.findByText("Email an 8-digit code");
  vi.useFakeTimers();
  try {
    await act(async () => { button.click(); });
    expect(screen.getByText(reference)).toBeVisible();
    for (let i = 0; i < 60; i++) await act(() => vi.advanceTimersByTimeAsync(1000));
    await act(async () => { button.click(); });
    expect(screen.queryByText(reference)).toBeNull();
    expect(screen.getByText(replacement)).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(15 * 60_000));
    expect(screen.queryByText(replacement)).toBeNull();
  } finally {
    vi.useRealTimers();
  }
}, 15_000);
