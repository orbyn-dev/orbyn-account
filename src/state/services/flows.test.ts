import { describe, expect, it, vi } from "vitest";
import { createMemoryKeyStore, emptySyncState } from "../../data/account/keyStore";
import { FakeAuthCrypto, fakeFreed } from "../../testing/FakeAuthCrypto";
import { createMockEngine } from "../../testing/MockEngine";
import { KeysForAnotherAccount, signIn, signOut, signUp } from "./flows";
import { createAuthServices } from "./auth";
import { concat, decodeBytes, encodeBytes, utf8, uuidBytes } from "../../lib/bytes";
import { fakeSignature } from "../../testing/fakeCrypto";
import { signedUp } from "../../testing/signedUp";

const crypto = new FakeAuthCrypto();
const SAM = { name: "Sam", email: "sam@example.com", password: "correct horse battery" };

describe("account entry waits for the shared crypto loader", () => {
  it.each([signIn, signUp])("does not use crypto or send requests until the module is ready", async (enter) => {
    const engine = createMockEngine();
    const keys = createMemoryKeyStore();
    let release!: () => void;
    let ready = false;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const services = createAuthServices({ keys, fetch: engine.fetch, baseUrl: "http://e.test", ensureCrypto: () => gate, crypto: () => { if (!ready) throw new Error("too early"); return crypto; }, wrapSecret: async () => new Uint8Array(32).fill(4) });
    const pending = enter(services, SAM).catch((error: unknown) => error);
    expect(engine.calls).toHaveLength(0);
    ready = true;
    release();
    const result = await pending;
    expect(engine.calls.length).toBeGreaterThan(0);
    if (typeof result === "object" && result && "cancel" in result && typeof result.cancel === "function") result.cancel();
  });

  it("does not start a stale sign-in after a sign-out during module loading", async () => {
    const engine = createMockEngine();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const services = createAuthServices({ keys: createMemoryKeyStore(), fetch: engine.fetch, baseUrl: "http://e.test", ensureCrypto: () => gate, crypto: () => crypto });
    const pending = signIn(services, SAM);
    await services.tokens.clear();
    release();
    await expect(pending).rejects.toMatchObject({ code: "session_changed" });
    expect(engine.calls).toHaveLength(0);
  });

  it.each([signIn, signUp])("does not send an account entry after its screen leaves during module loading", async (enter) => {
    const engine = createMockEngine();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const services = createAuthServices({ keys: createMemoryKeyStore(), fetch: engine.fetch, baseUrl: "http://e.test", ensureCrypto: () => gate, crypto: () => crypto });
    const controller = new AbortController();
    const pending = enter(services, SAM, controller.signal);
    controller.abort();
    release();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(engine.calls).toHaveLength(0);
  });
});

async function signedUpAndOut() {
  const engine = createMockEngine();
  const keys = createMemoryKeyStore();
  const wrap = new Uint8Array(32).fill(4);
  const services = createAuthServices({ fetch: engine.fetch, baseUrl: "http://e.test", keys, crypto: () => crypto, wrapSecret: async () => wrap.slice() });
  const first = await signedUp(engine, services, SAM);
  await keys.saveSnapshot(new Uint8Array([1, 2, 3])); // the engine's state, as an action would have left it
  await keys.clearSession();
  await services.tokens.clear();
  return { engine, keys, services, first };
}

describe("sign-in cancellation after crypto is ready", () => {
  it.each(["identity", "replacement"] as const)("finishes a consistent session when cancellation arrives after the %s binding commits", async (phase) => {
    const { engine, services, keys } = await signedUpAndOut();
    const input = phase === "replacement" ? { name: "Other", email: "other@example.com", password: SAM.password, replaceKeys: true } : SAM;
    if (phase === "replacement") {
      const other = createAuthServices({ keys: createMemoryKeyStore(), fetch: engine.fetch, baseUrl: "http://e.test", crypto: () => crypto, wrapSecret: async () => new Uint8Array(32).fill(4) });
      await signedUp(engine, other, input);
    }
    let entered!: () => void;
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => { entered = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    if (phase === "replacement") {
      const original = keys.replaceDevice;
      vi.spyOn(keys, "replaceDevice").mockImplementationOnce(async (device) => {
        await original(device); entered(); await gate;
      });
    } else {
      const original = keys.saveIdentity;
      vi.spyOn(keys, "saveIdentity").mockImplementationOnce(async (identity) => {
        await original(identity); entered(); await gate;
      });
    }
    const controller = new AbortController();
    const result = signIn(services, input, controller.signal);
    const settled = result.catch((error: unknown) => error);
    await waiting;
    controller.abort();
    release();
    await settled;
    const session = await result;
    expect(session).toMatchObject({ email: input.email });
    expect(services.tokens.getSession()).toEqual(session);
    expect(await services.keys.loadSession()).toEqual(session);
    expect(await services.keys.loadIdentity()).toMatchObject({ accountId: session.accountId, deviceId: session.deviceId, email: input.email });
  });

  it("rechecks cancellation after waiting for the engine lock before binding keys", async () => {
    const { services, keys } = await signedUpAndOut();
    const before = await keys.loadIdentity();
    const exclusive = services.engine.exclusive;
    let entered!: () => void;
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => { entered = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(services.engine, "exclusive").mockImplementationOnce(async (action) => {
      entered(); await gate; return exclusive(action);
    });
    const controller = new AbortController();
    const result = signIn(services, SAM, controller.signal).catch((error: unknown) => error);
    await waiting;
    controller.abort();
    release();
    expect(await result).toMatchObject({ name: "AbortError" });
    expect(services.tokens.getSession()).toBeNull();
    expect(await keys.loadIdentity()).toEqual(before);
  });

  it.each(["start", "finish"] as const)("does not bind keys or publish a session after cancellation during login %s", async (phase) => {
    const { services, keys } = await signedUpAndOut();
    const before = await keys.loadKeys();
    const beforeIdentity = await keys.loadIdentity();
    const beforeSnapshot = await keys.loadSnapshot();
    const releasedBefore = fakeFreed.keys;
    let entered!: () => void;
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => { entered = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    if (phase === "start") {
      const original = services.api.loginStart;
      vi.spyOn(services.api, "loginStart").mockImplementationOnce(async (input) => {
        const result = await original(input); entered(); await gate; return result;
      });
    } else {
      const original = services.api.loginFinish;
      vi.spyOn(services.api, "loginFinish").mockImplementationOnce(async (input) => {
        const result = await original(input); entered(); await gate; return result;
      });
    }
    const controller = new AbortController();
    const result = signIn(services, SAM, controller.signal).catch((error: unknown) => error);
    await waiting;
    controller.abort();
    release();
    expect(await result).toMatchObject({ name: "AbortError" });
    expect(services.tokens.getSession()).toBeNull();
    expect(await keys.loadSession()).toBeNull();
    expect(await keys.loadKeys()).toEqual(before);
    expect(await keys.loadIdentity()).toEqual(beforeIdentity);
    expect(await keys.loadSnapshot()).toEqual(beforeSnapshot);
    expect(fakeFreed.keys).toBe(releasedBefore + 1);
  });
});

describe("signing in binds the stored state to the account and device", () => {
  it("an engine action keeps the email, so signing in again to the same account asks nothing", async () => {
    const { keys, services } = await signedUpAndOut();
    const session = await signIn(services, SAM);
    await services.engine.run(session, () => 1);
    expect((await keys.loadIdentity())?.email).toBe(SAM.email);
    await keys.clearSession();
    await services.tokens.clear();
    await expect(signIn(services, SAM)).resolves.toMatchObject({ accountId: session.accountId });
  });

  it("the same account and device keep the saved state", async () => {
    const { keys, services, first } = await signedUpAndOut();
    await signIn(services, SAM);
    expect(await keys.loadSnapshot()).toEqual(new Uint8Array([1, 2, 3]));
    expect(await keys.loadIdentity()).toEqual({ accountId: first.accountId, deviceId: first.deviceId, email: SAM.email });
  });

  it("a different device id means the old row was removed: the saved trust state is wiped, the keys stay", async () => {
    const { keys, services, first } = await signedUpAndOut();
    await keys.saveIdentity({ accountId: first.accountId, deviceId: "00000000-0000-4000-8000-0000000000ee", email: SAM.email });
    // An edit was staged in the engine that is about to be dropped: it must be staged again, not cleared as sent.
    await keys.saveSyncState({ ...emptySyncState(), zones: ["list:inbox"], staged: { "task:t1": "k1" }, stagedZone: { "task:t1": "list:inbox" }, keysSent: { "list:inbox": "a" }, made: { "list:inbox": true } });
    const next = await signIn(services, SAM);
    expect(await keys.loadSnapshot()).toBeNull();
    const state = (await keys.loadSyncState())!;
    expect([state.staged, state.stagedZone, state.keysSent, state.made]).toEqual([{}, {}, {}, {}]);
    expect(await keys.loadKeys()).not.toBeNull();
    expect(await keys.loadIdentity()).toEqual({ accountId: next.accountId, deviceId: next.deviceId, email: SAM.email });
  });

  it("keys made for another account are replaced and the old state wiped", async () => {
    const { keys, services, first } = await signedUpAndOut();
    await keys.saveIdentity({ accountId: "00000000-0000-4000-8000-0000000000ff", deviceId: first.deviceId, email: SAM.email });
    const next = await signIn(services, SAM);
    expect(await keys.loadSnapshot()).toBeNull();
    expect(await keys.loadKeys()).not.toBeNull();
    expect(await keys.loadIdentity()).toEqual({ accountId: next.accountId, deviceId: next.deviceId, email: SAM.email });
  });

  it("a browser with no keys starts clean, whatever snapshot was left", async () => {
    const { keys, services } = await signedUpAndOut();
    await keys.clearKeys();
    await signIn(services, SAM);
    expect(await keys.loadSnapshot()).toBeNull();
    expect(await keys.loadKeys()).not.toBeNull();
  });

  /** Another account exists on the server, made from another browser. */
  async function otherAccount(engine: ReturnType<typeof createMockEngine>) {
    await signedUp(engine, createAuthServices({ fetch: engine.fetch, baseUrl: "http://e.test", keys: createMemoryKeyStore(), crypto: () => crypto, wrapSecret: async () => new Uint8Array(32).fill(8) }), {
      name: "Alex", email: "alex@example.com", password: "another long password",
    });
  }
  const OTHER = { email: "alex@example.com", password: "another long password" };
  const wrap = new Uint8Array(32).fill(4);

  it("another email asks first, naming the other account with most of it hidden, and sends nothing", async () => {
    const { engine, keys, services } = await signedUpAndOut();
    await otherAccount(engine);
    const calls = engine.calls.length;
    const error = await signIn(services, OTHER).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(KeysForAnotherAccount);
    expect((error as KeysForAnotherAccount).message).toBe(
      "This browser holds the keys for another Orbyn account (s•••@e•••.com). Signing in to a different account removes them from this browser.",
    );
    expect(engine.calls.length).toBe(calls); // not even a login start
    expect(await keys.loadKeys()).not.toBeNull();
  });

  it("after agreeing, a successful sign-in replaces the keys, sends no proof, and never registers the old key", async () => {
    const { engine, keys, services, first } = await signedUpAndOut();
    await otherAccount(engine);
    const signingKey = async () => crypto.deviceKeys.import((await keys.loadKeys())!, wrap).signingKey();
    const before = await signingKey();
    await keys.saveSnapshot(new Uint8Array([1, 2, 3]));
    await keys.quarantineSnapshot(new Uint8Array([5]));

    const next = await signIn(services, { ...OTHER, replaceKeys: true });

    expect(await signingKey()).not.toBe(before);
    const start = engine.calls.filter((c) => c.path === "/v1/sessions/login/start").at(-1)!.body as { trusted_device?: unknown };
    expect(start.trusted_device).toBeUndefined();
    expect(engine.state.trustedProofs).toBe(0);
    const finish = engine.calls.filter((c) => c.path === "/v1/sessions/login/finish").at(-1)!.body as { device: { signing_key: string } };
    expect(finish.device.signing_key).not.toBe(before);
    expect(await keys.loadSnapshot()).toBeNull();
    expect(await keys.loadQuarantine()).toEqual([]);
    expect(await keys.loadIdentity()).toEqual({ accountId: next.accountId, deviceId: next.deviceId, email: "alex@example.com" });
    expect(next.accountId).not.toBe(first.accountId);
  });

  it("a failed attempt leaves the old device exactly as it was", async () => {
    const { engine, keys, services } = await signedUpAndOut();
    await otherAccount(engine);
    const wrapKey = await globalThis.crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    await keys.saveWrapKey(wrapKey);
    await keys.saveSnapshot(new Uint8Array([1, 2, 3]));
    await keys.quarantineSnapshot(new Uint8Array([5]));
    const sealedKeys = await keys.loadKeys();
    const identity = await keys.loadIdentity();
    const unchanged = async () => {
      expect(await keys.loadKeys()).toEqual(sealedKeys);
      expect(await keys.loadSnapshot()).toEqual(new Uint8Array([1, 2, 3]));
      expect(await keys.loadWrapKey()).toBe(wrapKey);
      expect(await keys.loadIdentity()).toEqual(identity);
      expect(await keys.loadQuarantine()).toEqual([new Uint8Array([5])]);
    };

    // A wrong password fails on the device after the login start.
    await expect(signIn(services, { ...OTHER, password: "wrong wrong wrong", replaceKeys: true })).rejects.toThrow();
    await unchanged();
    // The server refuses the start.
    engine.refuseNext("/v1/sessions/login/start", 429, "too_many_attempts");
    await expect(signIn(services, { ...OTHER, replaceKeys: true })).rejects.toThrow();
    await unchanged();
    // The server refuses the finish.
    engine.refuseNext("/v1/sessions/login/finish", 500, "internal");
    await expect(signIn(services, { ...OTHER, replaceKeys: true })).rejects.toThrow();
    await unchanged();
    // An email that doesn't exist at all.
    await expect(signIn(services, { email: "nobody@example.com", password: "whatever whatever", replaceKeys: true })).rejects.toThrow();
    await unchanged();
  });

  it("keys with no email recorded are treated as another account's, and asked about", async () => {
    const { keys, services, first } = await signedUpAndOut();
    await keys.saveIdentity({ accountId: first.accountId, deviceId: first.deviceId });
    const error = await signIn(services, SAM).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(KeysForAnotherAccount);
    expect((error as KeysForAnotherAccount).maskedEmail).toBeNull();
  });

  it("replacing the keys runs under the engine's lock: an action in progress finishes and saves first", async () => {
    const { engine, keys, services, first } = await signedUpAndOut();
    await otherAccount(engine);
    await keys.saveSnapshot(new Uint8Array([1, 2, 3]));
    const old = await keys.loadKeys();
    let release!: () => void;
    // An action in another tab, still running, saves its state when it ends.
    const action = services.engine.run(first, () => new Promise<void>((r) => (release = r)));
    const signingIn = signIn(services, { ...OTHER, replaceKeys: true });
    await new Promise((r) => setTimeout(r, 40));
    expect(await keys.loadKeys()).toEqual(old); // not replaced while the action runs
    release();
    await action;
    await signingIn;
    expect(await keys.loadKeys()).not.toEqual(old);
    // The action's save came first and was then wiped; had the wipe run first, it would have been written back.
    expect(await keys.loadSnapshot()).toBeNull();
  });
});

describe("signing out and in again on one browser", () => {
  async function signedUpHere() {
    const engine = createMockEngine();
    const keys = createMemoryKeyStore();
    const services = createAuthServices({ fetch: engine.fetch, baseUrl: "http://e.test", keys, crypto: () => crypto, wrapSecret: async () => new Uint8Array(32).fill(4) });
    const first = await signedUp(engine, services, SAM);
    return { engine, keys, services, first };
  }

  it("Keep on this browser keeps the device's keys, so signing in again is the same trusted device with no approval", async () => {
    const { engine, keys, services, first } = await signedUpHere();
    await signOut(services, { keepDevice: true });
    expect(services.tokens.getSession()).toBeNull();
    expect(await keys.loadKeys()).not.toBeNull();
    const devicesBefore = engine.accounts.get(SAM.email)!.devices?.length;
    const again = await signIn(services, SAM);
    expect(again.deviceId).toBe(first.deviceId);
    expect(again.deviceState).toBe("trusted");
    expect(engine.accounts.get(SAM.email)!.devices?.length).toBe(devicesBefore);
  });

  it("Remove from this browser drops the keys, so signing in again is a new device that needs approving", async () => {
    const { keys, services, first } = await signedUpHere();
    await signOut(services);
    expect(await keys.loadKeys()).toBeNull();
    const again = await signIn(services, SAM);
    expect(again.deviceId).not.toBe(first.deviceId);
    expect(again.deviceState).not.toBe("trusted");
  });
});

describe("password setup rotation", () => {
  it("signs a replacement only after authenticating on the saved device", async () => {
    const { services } = await signedUpAndOut();
    const start = services.api.loginStart;
    const offer = vi.spyOn(services.api, "loginStart").mockImplementation(async body => ({
      ...await start(body),
      rotation: { version: 0x01020304, registration_response: encodeBytes(utf8("fake-registration-response")) },
    }));
    const finish = vi.spyOn(services.api, "loginFinish");
    await expect(signIn(services, { ...SAM, password: "wrong" })).rejects.toBeDefined();
    expect(finish).not.toHaveBeenCalled();
    await signIn(services, SAM);
    expect(offer.mock.calls[1]![0].rotation_request).toBe(encodeBytes(utf8("fake-registration-request")));
    const body = finish.mock.calls[0]![0];
    expect(body.rotation?.version).toBe(0x01020304);
    const upload = decodeBytes(body.rotation!.registration_upload);
    const bytes = concat(uuidBytes(body.login_id), Uint8Array.of(1, 2, 3, 4), upload);
    expect(body.rotation?.signature).toBe(encodeBytes(fakeSignature(decodeBytes(body.device.signing_key), "orbyn/opaque-rotation/v1", bytes)));
  });

  it("keeps legacy sign-in and new devices free of replacement uploads", async () => {
    const { services, engine } = await signedUpAndOut();
    const finish = vi.spyOn(services.api, "loginFinish");
    await signIn(services, SAM);
    expect(finish.mock.calls[0]![0].rotation).toBeUndefined();
    const fresh = createAuthServices({ keys: createMemoryKeyStore(), fetch: engine.fetch, baseUrl: "http://e.test", crypto: () => crypto, wrapSecret: async () => new Uint8Array(32).fill(4) });
    const start = vi.spyOn(fresh.api, "loginStart");
    await signIn(fresh, SAM);
    expect(start.mock.calls[0]![0].rotation_request).toBeUndefined();
  });

  it.each([undefined, 2])("echoes registration version %s only when supplied", async (version) => {
    const engine = createMockEngine();
    const services = createAuthServices({ keys: createMemoryKeyStore(), fetch: engine.fetch, baseUrl: "http://e.test", crypto: () => crypto, wrapSecret: async () => new Uint8Array(32).fill(4) });
    const start = services.api.registerStart;
    vi.spyOn(services.api, "registerStart").mockImplementation(async body => ({ ...await start(body), setup_version: version }));
    const finish = vi.spyOn(services.api, "registerFinish");
    await signedUp(engine, services, SAM);
    expect(finish.mock.calls[0]![0].setup_version).toBe(version);
  });
});
