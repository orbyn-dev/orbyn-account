// @vitest-environment-options {"url":"https://account.orbyn.dev/"}
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "../../App";
import { AuthProvider } from "../../state/account";
import { createMemoryKeyStore, emptySyncState } from "../../data/account/keyStore";
import { createAuthServices } from "../../state/services/auth";
import { createMockEngine, MOCK_TOTP_CODE } from "../../testing/MockEngine";
import { FakeAuthCrypto } from "../../testing/FakeAuthCrypto";
import { signedUp } from "../../testing/signedUp";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAuthApi } from "../../data/remote/auth";
import { ComputeConsent, computeRequest } from "./ComputeConsent";

afterEach(cleanup);

const redirect = "https://compute.orbyn.dev/";
const engine = "https://api.orbyn.dev";
const params = {
  state: "s".repeat(43), code_challenge: "c".repeat(43), redirect_uri: redirect,
  client_id: "compute-web", response_type: "code", scope: "compute:read", code_challenge_method: "S256",
};
const address = (updates = {}) => new URL("https://account.orbyn.dev/sign-in?" + new URLSearchParams({ ...params, ...updates }));

describe("Compute authorization", () => {
  it("requires completed two-factor login and explicit consent on a trusted device", async () => {
    vi.stubEnv("VITE_ENGINE_URL", engine);
    window.history.replaceState(null, "", address().pathname + address().search);
    const mock = createMockEngine();
    const crypto = new FakeAuthCrypto();
    const services = createAuthServices({
      fetch: mock.fetch, baseUrl: engine, crypto: () => crypto, keys: createMemoryKeyStore(),
      wrapSecret: async () => new Uint8Array(32).fill(4),
    });
    const person = { name: "Test", email: "test@example.com", password: "test password for login" };
    await signedUp(mock, services, person);
    mock.accounts.get(person.email)!.totp = { enabled: true, recovery: ["A"] };
    await services.tokens.clear();
    // Simulate a missing device proof so the mock Engine requires MFA even on this known device.
    const start = services.api.loginStart;
    services.api.loginStart = (request) => start({ ...request, trusted_device: undefined });
    const consent = vi.spyOn(services.api, "authorizeCompute").mockRejectedValue(new Error("offline"));
    try {
      const { unmount } = render(<App auth={services} />);
      await userEvent.type(await screen.findByLabelText("Email"), person.email);
      await userEvent.type(screen.getByLabelText("Password"), person.password);
      await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
      await userEvent.type(await screen.findByLabelText("Code"), MOCK_TOTP_CODE);
      expect(screen.queryByText("Continue to Compute")).not.toBeInTheDocument();
      expect(consent).not.toHaveBeenCalled();
      await userEvent.click(screen.getByRole("button", { name: "Continue" }));
      const approve = await screen.findByRole("button", { name: "Continue to Compute" });
      expect(consent).not.toHaveBeenCalled();
      await userEvent.click(approve);
      expect(await screen.findByRole("alert")).toHaveTextContent("Could not authorize");
      expect(consent).toHaveBeenCalledWith(redirect, params.code_challenge);
      unmount();
      render(<App auth={services} />);
      expect(await screen.findByRole("button", { name: "Continue to Compute" })).toBeEnabled();
      expect(consent).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllEnvs();
      window.history.replaceState(null, "", "/");
    }
  });

  it("allows retry or cancellation after staying to protect unsaved keys", async () => {
    vi.stubEnv("VITE_ENGINE_URL", engine);
    window.history.replaceState(null, "", address().pathname + address().search);
    try {
      const services = createAuthServices({ keys: createMemoryKeyStore() });
      vi.spyOn(services.api, "currentDevice").mockResolvedValue({
        device: { id: "d", name: "Browser", platform: "web", state: "trusted", current: true,
          signing_key: "s", agreement_key: "k", created_at: "2026-01-01T00:00:00Z", approved_by: null, approval_signature: null },
        approval: null, totp_enabled: false, totp_pending: false,
      });
      services.keys.holdInMemory();
      await services.keys.saveSyncState({ ...emptySyncState(), made: { zone: true } });
      await services.tokens.set({
        token: "fixture", email: "test@example.com", name: "Test", accountId: "a", deviceId: "d",
        deviceState: "trusted", expiresAt: new Date(Date.now() + 60_000).toISOString(),
      });
      const authorize = vi.spyOn(services.api, "authorizeCompute")
        .mockResolvedValueOnce({ code: "a".repeat(43), expires_in: 60 })
        .mockResolvedValueOnce({ code: "b".repeat(43), expires_in: 60 });
      const replace = vi.fn((url: string) => {
        const closing = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(closing);
        return { url, prevented: closing.defaultPrevented };
      });
      render(<AuthProvider services={services}><ComputeConsent replace={replace} /></AuthProvider>);
      const approve = await screen.findByRole("button", { name: "Continue to Compute" });
      // MemoryOnlyGuard reads the unsent-zone state asynchronously when it mounts; let that settle
      // before replacing, so the beforeunload question is armed regardless of machine load.
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      await userEvent.click(approve);
      expect(replace.mock.results[0]?.value.prevented).toBe(true);
      expect(approve).toBeEnabled();
      await userEvent.click(approve);
      expect(authorize).toHaveBeenCalledTimes(2);
      expect(replace.mock.calls[1]?.[0]).toContain("code=" + "b".repeat(43));
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(replace.mock.calls[2]?.[0]).toContain("error=access_denied");
    } finally {
      vi.unstubAllEnvs();
      window.history.replaceState(null, "", "/");
    }
  });

  it("pins the exact registered destination, environment, scope and proof", () => {
    expect(computeRequest(address(), engine)?.redirect).toBe(redirect);
    expect(computeRequest(address(), "https://api-staging.orbyn.dev")).toBeNull();
    for (const changes of [
      { redirect_uri: redirect + "redirect" }, { redirect_uri: "https://compute.orbyn.dev.evil.example/" },
      { redirect_uri: "https://compute-staging.orbyn.dev/" }, { redirect_uri: redirect + "?x" },
      { code_challenge_method: "plain" }, { code_challenge: "" }, { state: "" }, { scope: "compute:write" },
      { client_id: "other" }, { response_type: "token" },
    ]) expect(computeRequest(address(changes), engine)).toBeNull();
    const duplicate = address();
    duplicate.searchParams.append("state", params.state);
    expect(computeRequest(duplicate, engine)).toBeNull();
  });

  it("authorizes with the Account session, without disclosing state or following redirects", async () => {
    const send = vi.fn<typeof fetch>(async () =>
      Response.json({ code: "x".repeat(43), expires_in: 60 }));
    const api = createAuthApi({ baseUrl: engine, token: () => "account-fixture", fetch: send, onUnauthorized: vi.fn() });
    await api.authorizeCompute(redirect, params.code_challenge);
    const [url, init] = send.mock.calls[0]!;
    expect(url).toBe(engine + "/v1/oauth/authorize");
    expect(init).toMatchObject({ method: "POST", headers: { authorization: "Bearer account-fixture" },
      redirect: "error", credentials: "omit", cache: "no-store" });
    expect(JSON.parse(String(init?.body))).toEqual({ ...params, state: undefined });
  });
});
