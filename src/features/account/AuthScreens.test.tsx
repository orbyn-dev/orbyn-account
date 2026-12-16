// @vitest-environment-options {"url":"https://account.orbyn.dev/"}
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "../../App";
import { createMemoryKeyStore } from "../../data/account/keyStore";
import { createAuthServices, type AuthServices } from "../../state/services/auth";
import { FakeAuthCrypto } from "../../testing/FakeAuthCrypto";
import { createMockEngine, type MockEngine } from "../../testing/MockEngine";
import { signedUp } from "../../testing/signedUp";

const SAM = { name: "Sam", email: "sam@example.com", password: "correct horse battery" };

let engine: MockEngine;
let services: AuthServices;

/** A fresh auth service over the mock engine (same shape as the other journey tests). */
function open() {
  services = createAuthServices({
    fetch: engine.fetch,
    baseUrl: "http://e.test",
    keys: createMemoryKeyStore(),
    crypto: () => new FakeAuthCrypto(),
    wrapSecret: async () => new Uint8Array(32).fill(4),
  });
  return services;
}

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  engine = createMockEngine();
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("the public auth screens keep the journey rules", () => {
  it("moves focus to the new heading as the entry screens change", async () => {
    open();
    render(<App auth={services} />);
    const welcome = await screen.findByRole("heading", { name: "Welcome to Orbyn" });
    await waitFor(() => expect(welcome).toHaveFocus());
    await userEvent.click(screen.getByRole("button", { name: "Create an account" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Orbyn is invite-only for now" })).toHaveFocus());
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Sign in" })).toHaveFocus());
  });

  it("an invite the engine refuses keeps the typed code in the field and focuses the error", async () => {
    engine.requireInvites(); // no usable code: every code is refused
    open();
    render(<App auth={services} />);
    await userEvent.click(await screen.findByRole("button", { name: "Create an account" }));
    const field = await screen.findByLabelText("Invite code");
    await userEvent.type(field, "abcd efgh jklm npqr");
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    const error = await screen.findByText("This invite code didn’t work. Check it and try again.");
    await waitFor(() => expect(error).toHaveFocus());
    expect(field).toHaveValue("ABCD-EFGH-JKLM-NPQR");
    expect(field).toHaveAttribute("aria-invalid", "true");
  });

  it("a failed sign-in keeps the email and password typed and puts focus on the error", async () => {
    open();
    await signedUp(engine, services, SAM);
    await services.tokens.clear();
    engine.refuseNext("/v1/sessions/login/start", 401, "login_failed", "That email and password don’t match.");
    render(<App auth={services} />);
    await userEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    await userEvent.type(await screen.findByLabelText("Email"), SAM.email);
    await userEvent.type(screen.getByLabelText("Password"), SAM.password);
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    const alert = await screen.findByRole("alert");
    await waitFor(() => expect(alert).toHaveFocus());
    expect(screen.getByLabelText("Email")).toHaveValue(SAM.email);
    expect(screen.getByLabelText("Password")).toHaveValue(SAM.password);
  });

  it("keeps the sign-up form while the email code is awaited, and Change email brings it back with its values", async () => {
    open();
    render(<App auth={services} />);
    await userEvent.click(await screen.findByRole("button", { name: "Create an account" }));
    await userEvent.type(await screen.findByLabelText("Invite code"), "ABCD-EFGH-JKLM-NPQR");
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    await userEvent.type(await screen.findByLabelText("Name (optional)"), "Sam");
    await userEvent.type(screen.getByLabelText("Email"), SAM.email);
    await userEvent.type(screen.getByLabelText("Password"), SAM.password);
    await userEvent.click(screen.getByRole("button", { name: "Continue with a password" }));
    expect(await screen.findByRole("heading", { name: "Check your inbox" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Change email" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Create your account" })).toBeInTheDocument());
    expect(screen.getByLabelText("Name (optional)")).toHaveValue("Sam");
    expect(screen.getByLabelText("Email")).toHaveValue(SAM.email);
    expect(screen.getByLabelText("Password")).toHaveValue("");
  });
});
