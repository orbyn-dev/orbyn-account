import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App";
import { ClockProvider } from "../../state/clock";
import { createMemoryKeyStore } from "../../data/account/keyStore";
import { createAuthServices } from "../../state/services/auth";
import { FakeAuthCrypto } from "../../testing/FakeAuthCrypto";
import { createMockEngine, MOCK_TOTP_CODE, type MockEngine } from "../../testing/MockEngine";
import { signedUp } from "../../testing/signedUp";

const NOW = new Date(2026, 10, 7, 10, 0);
const crypto = new FakeAuthCrypto();
const SAM = { name: "Sam", email: "sam@example.com", password: "correct horse battery" };
let engine: MockEngine;
let now = NOW.getTime();

async function open(options: { twoFactor?: boolean; aged?: boolean } = {}) {
  window.history.replaceState(null, "", "/protection/two-factor");
  const services = createAuthServices({
    fetch: engine.fetch,
    baseUrl: "http://e.test",
    keys: createMemoryKeyStore(),
    crypto: () => crypto,
    wrapSecret: async () => new Uint8Array(32).fill(4),
    now: () => now,
  });
  await signedUp(engine, services, SAM);
  if (options.twoFactor) engine.accounts.get(SAM.email)!.totp = { enabled: true, recovery: ["A"] };
  if (options.aged) engine.ageSessions();
  render(
    <ClockProvider value={() => NOW}>
      <App auth={services} />
    </ClockProvider>,
  );
  return services;
}

const turnOn = async () => {
  await userEvent.click(await screen.findByRole("button", { name: "Turn on" }));
  await screen.findByRole("img", { name: "QR code for your authenticator app" });
};

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("offline"))));
  now = NOW.getTime();
  engine = createMockEngine(() => now);
});
afterEach(() => cleanup());

describe("Two-factor sign-in on the account portal (/protection/two-factor)", () => {
  it("off: one row with Turn on", async () => {
    await open();
    expect(await screen.findByText(/^Off · ask for a code from an authenticator app/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Two-factor sign-in" })).toBeInTheDocument();
  });

  it("set up: a QR code, the key to type, an app link, a code field, and Turn on only once six digits are typed; a wrong code is said under the field", async () => {
    await open();
    await turnOn();
    expect(screen.getByLabelText("Secret key")).toHaveTextContent("JBSW Y3DP EHPK 3PXP");
    expect(screen.getByText("This key works for 10 minutes.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "open it in your authenticator app" })).toHaveAttribute("href", expect.stringMatching(/^otpauth:/));
    const field = screen.getByLabelText("2. Enter the 6-digit code from the app");
    const submit = screen.getByRole("button", { name: "Turn on" });
    expect(submit).toBeDisabled();
    await userEvent.type(field, "000000");
    expect(submit).toBeEnabled();
    await userEvent.click(submit);
    const wrong = await screen.findByText("That code isn’t right. Check the time on your device and try again.");
    expect(wrong).toBeInTheDocument();
    // The journey rule: a validation error keeps the input and takes focus.
    expect(wrong).toHaveFocus();
    expect(field).toHaveValue("000000");
  });

  it("a key older than ten minutes says it expired, dims it, and Start again makes a new one", async () => {
    await open();
    await turnOn();
    engine.accounts.get(SAM.email)!.totp!.startedAt = now - 11 * 60_000;
    await userEvent.type(screen.getByLabelText("2. Enter the 6-digit code from the app"), MOCK_TOTP_CODE);
    await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
    const banner = await screen.findByRole("alert");
    expect(banner).toHaveTextContent("This key has expired. Start again to get a new one.");
    expect(screen.getByLabelText("2. Enter the 6-digit code from the app")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Turn on" })).toBeDisabled();
    await userEvent.click(within(banner).getByRole("button", { name: "Start again" }));
    await waitFor(() => expect(screen.queryByText("This key has expired. Start again to get a new one.")).toBeNull());
    expect(screen.getByLabelText("2. Enter the 6-digit code from the app")).toBeEnabled();
  });

  it("the right code shows ten recovery codes once, Done stays off until I saved them, then it is on; Turn off asks, and Cancel leaves it on", async () => {
    await open();
    await turnOn();
    await userEvent.type(screen.getByLabelText("2. Enter the 6-digit code from the app"), MOCK_TOTP_CODE);
    await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
    const list = await screen.findByRole("list", { name: "Recovery codes" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(10);
    expect(screen.getByText("Protection · Recovery codes")).toBeInTheDocument();
    const done = screen.getByRole("button", { name: "Done" });
    expect(done).toBeDisabled();
    await userEvent.click(screen.getByLabelText("I saved them"));
    await userEvent.click(done);
    expect(await screen.findByText("On · authenticator app")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Turn off" }));
    const dialog = screen.getByRole("dialog", { name: "Turn off two-factor?" });
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(within(dialog).getByText("Signing in on a new device will only need your password. Your recovery codes stop working.")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(engine.accounts.get(SAM.email)!.totp?.enabled).toBe(true);
  });

  it("Escape closes the turn-off dialog, leaves two-factor on, and returns focus to Turn off", async () => {
    await open({ twoFactor: true });
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetParent");
    // jsdom has no layout: give connected elements an offsetParent so the dialog's real focus-return path runs.
    Object.defineProperty(HTMLElement.prototype, "offsetParent", { configurable: true, get(this: HTMLElement) { return this.isConnected ? document.body : null; } });
    try {
      // Let the route's heading focus run before the click, so the dialog captures the button as its opener.
      await waitFor(() => expect(screen.getByRole("heading", { name: "Two-factor sign-in" })).toHaveFocus());
      const trigger = await screen.findByRole("button", { name: "Turn off" });
      await userEvent.click(trigger);
      const dialog = screen.getByRole("dialog", { name: "Turn off two-factor?" });
      fireEvent(dialog, new Event("cancel", { cancelable: true }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(engine.accounts.get(SAM.email)!.totp?.enabled).toBe(true);
      await waitFor(() => expect(trigger).toHaveFocus());
    } finally {
      if (original) Object.defineProperty(HTMLElement.prototype, "offsetParent", original);
      else delete (HTMLElement.prototype as unknown as { offsetParent?: unknown }).offsetParent;
    }
  });

  it("Turn off with an old sign-in asks Confirm it’s you first, and turns it off after the password", async () => {
    await open({ twoFactor: true, aged: true });
    await userEvent.click(await screen.findByRole("button", { name: "Turn off" }));
    await userEvent.click(within(screen.getByRole("dialog", { name: "Turn off two-factor?" })).getByRole("button", { name: "Turn off" }));
    const ask = await screen.findByRole("dialog", { name: "Confirm it’s you" });
    expect(within(ask).getByText("To turn off two-factor")).toBeInTheDocument();
    expect(engine.accounts.get(SAM.email)!.totp?.enabled).toBe(true);
    await userEvent.type(within(ask).getByLabelText("Password"), SAM.password);
    await userEvent.click(within(ask).getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText(/^Off · ask for a code/)).toBeInTheDocument();
    expect(engine.accounts.get(SAM.email)!.totp).toBeUndefined();
  });

  it("Turn on with an old sign-in asks Confirm it’s you first", async () => {
    await open({ aged: true });
    await userEvent.click(await screen.findByRole("button", { name: "Turn on" }));
    const ask = await screen.findByRole("dialog", { name: "Confirm it’s you" });
    expect(within(ask).getByText("To turn on two-factor")).toBeInTheDocument();
    await userEvent.type(within(ask).getByLabelText("Password"), SAM.password);
    await userEvent.click(within(ask).getByRole("button", { name: "Confirm" }));
    expect(await screen.findByRole("img", { name: "QR code for your authenticator app" })).toBeInTheDocument();
  });
});
