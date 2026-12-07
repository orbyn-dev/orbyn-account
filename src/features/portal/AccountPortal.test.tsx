import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App";
import { ClockProvider } from "../../state/clock";
import { createMemoryKeyStore } from "../../data/account/keyStore";
import { createAuthServices } from "../../state/services/auth";
import { PROTECTION_GENESIS } from "../../testing/protectionFake";
import { FakeAuthCrypto } from "../../testing/FakeAuthCrypto";
import { createMockEngine, type MockEngine } from "../../testing/MockEngine";
import { signedUp } from "../../testing/signedUp";

const NOW = new Date(2026, 10, 7, 10, 0);
const crypto = new FakeAuthCrypto();
const SAM = { name: "Sam", email: "sam@example.com", password: "correct horse battery" };
let engine: MockEngine;

async function open(path: string, options: { twoFactor?: boolean } = {}) {
  window.history.replaceState(null, "", path);
  const services = createAuthServices({
    fetch: engine.fetch,
    baseUrl: "http://e.test",
    keys: createMemoryKeyStore(),
    crypto: () => crypto,
    wrapSecret: async () => new Uint8Array(32).fill(4),
    now: () => NOW.getTime(),
  });
  await signedUp(engine, services, SAM);
  if (options.twoFactor) engine.accounts.get(SAM.email)!.totp = { enabled: true, recovery: ["A"] };
  render(
    <ClockProvider value={() => NOW}>
      <App auth={services} />
    </ClockProvider>,
  );
  return services;
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("offline"))));
  engine = createMockEngine(() => NOW.getTime());
});
afterEach(() => cleanup());

describe("the Orbyn Account portal", () => {
  it("/ defaults to Protection with sidebar links for Protection, Devices, Delete account, and Sign out", async () => {
    await open("/");
    const aside = await screen.findByRole("complementary", { name: "Account" });
    expect(aside).toHaveAttribute("data-pinned", "true");
    expect(aside).toHaveAttribute("data-expanded", "true");
    const nav = within(aside).getByRole("navigation", { name: "Account pages" });
    expect(within(nav).getByRole("link", { name: "Protection" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: "Devices" })).toHaveAttribute("href", "/devices");
    expect(within(nav).getByRole("link", { name: "Delete account" })).toHaveAttribute("href", "/delete-account");
    expect(within(nav).getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    expect(screen.getByText(SAM.email.toLowerCase())).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Protection" })).toBeInTheDocument();
    expect(screen.getAllByText("Data protection")).toHaveLength(1);
    await waitFor(() => expect(screen.getByText(/^Off · ask for a code/)).toBeInTheDocument());
    expect(screen.getByRole("link", { name: "Set up" })).toHaveAttribute("href", "/protection/two-factor");
  });

  it("Review devices on /protection navigates to /devices", async () => {
    window.history.replaceState(null, "", "/protection");
    const services = createAuthServices({
      fetch: engine.fetch,
      baseUrl: "http://e.test",
      keys: createMemoryKeyStore(),
      crypto: () => crypto,
      wrapSecret: async () => new Uint8Array(32).fill(4),
      now: () => NOW.getTime(),
    });
    await signedUp(engine, services, SAM);
    engine.accounts.get(SAM.email)!.protection = [
      {
        level: "standard",
        seq: 1,
        prev: PROTECTION_GENESIS,
        signed_at: Math.floor(NOW.getTime() / 1000) as unknown as bigint,
        signer_device_id: "d-untrusted",
        signature: "sig",
      },
    ];
    render(
      <ClockProvider value={() => NOW}>
        <App auth={services} />
      </ClockProvider>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Review devices" }));
    expect(await screen.findByRole("heading", { name: "Devices" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/devices");
  });

  it("says two-factor is on, and offers to manage it", async () => {
    await open("/protection", { twoFactor: true });
    expect(await screen.findByText("On · authenticator app")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Manage" })).toHaveAttribute("href", "/protection/two-factor");
  });

  it("/devices lists trusted devices and offers Add a device and Sign out everywhere", async () => {
    await open("/devices");
    expect(await screen.findByRole("heading", { name: "Devices" })).toBeInTheDocument();
    const list = await screen.findByRole("list", { name: "Devices" });
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(1));
    expect(screen.getByRole("button", { name: "Add a device" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out everywhere" })).toBeInTheDocument();
  });

  it("/delete-account shows the Delete account flow", async () => {
    await open("/delete-account");
    expect(await screen.findByRole("heading", { name: "Delete account" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete account…" })).toBeInTheDocument();
  });

  it("Sign out renders inside .side-foot and signs this device out", async () => {
    const services = await open("/protection");
    const signOut = await screen.findByRole("button", { name: "Sign out" });
    expect(signOut.closest(".side-foot")).not.toBeNull();
    await userEvent.click(signOut);
    await waitFor(() => expect(services.tokens.getSession()).toBeNull());
  });

  it.each([
    ["/protection", "Protection"],
    ["/protection/two-factor", "Protection"],
    ["/devices", "Devices"],
    ["/delete-account", "Delete account"],
  ] as const)("marks %s active on %s nav link with aria-current and .on", async (route, activeLabel) => {
    await open(route);
    const nav = await screen.findByRole("navigation", { name: "Account pages" });
    for (const label of ["Protection", "Devices", "Delete account"]) {
      const link = within(nav).getByRole("link", { name: label });
      if (label === activeLabel) {
        expect(link).toHaveAttribute("aria-current", "page");
        expect(link).toHaveClass("on");
      } else {
        expect(link).not.toHaveAttribute("aria-current");
        expect(link).not.toHaveClass("on");
      }
    }
  });
});
