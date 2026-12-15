import { normaliseSignupCode } from "../../core/account/signupCode";
import { ApiFailure } from "../../core/account/errors";
import { isAuthFailed, type ApprovalEngine, type AuthCrypto, type DeviceKeys, type PendingRegistration } from "../../core/account/authCrypto";
import { concat, decodeBytes, encodeBytes, utf8, uuidBytes } from "../../lib/bytes";
import { emptySyncState, type StoredSession } from "../../data/account/keyStore";
import type { Device } from "../../generated/Device";
import type { DeviceList } from "../../generated/DeviceList";
import type { ProtectionLevel } from "../../generated/ProtectionLevel";
import type { ProtectionLink } from "../../generated/ProtectionLink";
import type { NewDevice } from "../../generated/NewDevice";
import type { SecondFactorLogin } from "../../generated/SecondFactorLogin";
import type { SecondFactorRequired } from "../../generated/SecondFactorRequired";
import type { SessionCreated } from "../../generated/SessionCreated";
import { deviceName } from "../../data/account/deviceName";
import type { AuthServices } from "./auth";

const toStored = (s: SessionCreated, email: string, name: string): StoredSession => ({
  token: s.token,
  accountId: s.account_id,
  deviceId: s.device_id,
  deviceState: s.device_state,
  expiresAt: s.expires_at,
  email,
  name,
});

function setupVersion(value: number): number {
  if (!Number.isInteger(value) || value < 1 || value > 0x7fffffff) {
    throw new ApiFailure("invalid_request", 0, "The server returned an invalid password setup version.");
  }
  return value;
}

function describeDevice(keys: DeviceKeys): NewDevice {
  return { name: deviceName(), platform: "web", signing_key: keys.signingKey(), agreement_key: keys.agreementKey() };
}

/**
 * The password was right but the account has two-factor on: the engine issued no session and asked for a code. This holds the
 * sign-in open (the device's keys stay in memory, nothing is stored) until `complete` gets a code or a recovery code that works,
 * or `cancel` lets it go. A wrong code throws the engine's `second_factor_failed` and leaves the sign-in open to try again; the
 * engine closes it after five (then `complete` throws `login_failed` and the keys are released).
 */
export class SecondFactorNeeded extends Error {
  constructor(
    readonly complete: (factor: { code?: string; recoveryCode?: string }) => Promise<StoredSession>,
    readonly cancel: () => void,
  ) {
    super("Enter the code from your authenticator app to finish signing in.");
    this.name = "SecondFactorNeeded";
  }
}

/** A failure the person can read, from anything these flows throw. */
function asFailure(error: unknown): never {
  if (isAuthFailed(error)) throw new ApiFailure("login_failed", 401, "That email and password don’t match.");
  if (error instanceof Error && /^(invalid_message|invalid_email|already_finished|failed):/.test(error.message)) {
    throw new ApiFailure("invalid_request", 0, "Something went wrong with the sign-in. Try again.");
  }
  throw error;
}

function emailOrFail(crypto: AuthCrypto, email: string): string {
  const normal = crypto.normalizeEmail(email);
  if (!normal) throw new ApiFailure("invalid_email", 400, "Enter a valid email address.");
  return normal;
}

/**
 * A sign-up that waits for the code sent to the address. There is no account and no session yet, and nothing is stored: the device's
 * keys are only in memory until the code is right (then they are stored and the session is kept), and are let go if the sign-up is
 * cancelled or the page closes, so an abandoned sign-up leaves nothing behind. The engine keeps the sign-up 30 minutes after the
 * last code it sent.
 */
export interface PendingSignUp {
  readonly signupId: string;
  readonly email: string;
  /** The eight-character code from the email (any case, with or without the hyphen). A wrong one throws `invalid_email_code` and leaves the sign-up open (the engine closes it after five). */
  verify(code: string): Promise<StoredSession>;
  /** Asks for a new code (the engine allows three an hour and answers the same whatever happens). */
  resend(): Promise<void>;
  /** Lets go of the keys: the sign-up is simply gone. */
  cancel(): void;
}

/** The account was made, but this browser could not keep the device's keys: signing in again is the way on. */
/** Nothing was created: this browser cannot make the secret the keys are sealed under, so a sign-up cannot start here. */
export const NO_MEMORY = "This browser can’t hold the keys of an Orbyn account.";
export const KEYS_NOT_SAVED = "Account created, but this browser couldn’t save its keys. Sign in with your email and password to continue.";

async function accountCrypto(services: AuthServices, signal?: AbortSignal): Promise<AuthCrypto> {
  const generation = services.tokens.getGeneration();
  if (signal?.aborted) throw new DOMException("Account entry cancelled.", "AbortError");
  await services.ensureCrypto();
  if (signal?.aborted) throw new DOMException("Account entry cancelled.", "AbortError");
  if (generation !== services.tokens.getGeneration()) throw new ApiFailure("session_changed", 0, "Something went wrong with the sign-in. Try again.");
  return services.crypto();
}

/** Starts a sign-up: the password steps and the device's first signature, then the engine sends a code to the address. */
export async function signUp(services: AuthServices, input: { name: string; email: string; password: string; invite?: string }, signal?: AbortSignal): Promise<PendingSignUp> {
  const crypto = await accountCrypto(services, signal); // refuses before anything is sent when sign-in is not in this build
  // Before anything is created: if this browser cannot even hold the keys in memory, say so while nothing exists yet.
  try {
    (await services.freshWrap()).secret.fill(0);
  } catch {
    throw new ApiFailure("no_memory", 0, NO_MEMORY);
  }
  let keys: DeviceKeys | null = null;
  let held = false;
  try {
    const email = emailOrFail(crypto, input.email);
    const password = utf8(input.password);
    const pending = crypto.startRegistration(password);
    const started = await services.api.registerStart({ email, registration_request: encodeBytes(pending.request) });
    let upload: Uint8Array;
    try {
      upload = crypto.finishRegistration(pending, password, decodeBytes(started.registration_response));
    } finally {
      pending.free?.();
    }
    keys = crypto.deviceKeys.create();
    const waiting = await services.api.registerFinish({
      email,
      ...(started.setup_version === undefined ? {} : { setup_version: setupVersion(started.setup_version) }),
      registration_upload: encodeBytes(upload),
      device: describeDevice(keys),
      device_signature: encodeBytes(keys.signRegistration(email, upload)),
      // Judged first by the engine, before any address logic; it is spent only when the email code is right. Ignored when sign-up is open.
      invite: input.invite,
    });
    held = true;
    const mine = keys;
    // Only what the verify step needs: not the whole input, which holds the password.
    const name = input.name.trim();
    let released = false;
    let keepKeys: (() => Promise<StoredSession>) | null = null;
    const release = () => {
      if (released) return;
      released = true;
      mine.free();
    };
    /** Keeps the keys; they stay in memory only while saving them can still be tried again, and any other end lets them go. */
    const finish = async (): Promise<StoredSession> => {
      try {
        let session: StoredSession;
        try {
          session = await keepKeys!();
        } catch (e) {
          if (!(e instanceof ApiFailure && e.code === "keys_not_saved")) throw e;
          // Storage refuses: the account exists, so this tab goes on with the keys in memory only. They are never written anywhere, so
          // an approval from this tab can run, and "Try saving again" moves them into storage if it starts to work.
          services.keys.holdInMemory();
          try {
            session = await keepKeys!();
          } catch (inMemory) {
            await services.keys.clearDevice();
            throw inMemory;
          }
        }
        release();
        return session;
      } catch (e) {
        if (!(e instanceof ApiFailure && e.code === "keys_not_saved")) release();
        throw e;
      }
    };
    return {
      signupId: waiting.signup_id,
      email,
      verify: async (code) => {
        if (released) throw new ApiFailure("invalid_email_code", 400, "That code didn’t work.");
        const created = await services.api.emailVerify({ signup_id: waiting.signup_id, code: normaliseSignupCode(code) });
        // Only now is there an account and a session, so only now are the keys kept.
        const keep = async (): Promise<StoredSession> => {
          try {
            // All or nothing: the keys, the wrapping key they are sealed under and the identity go in one transaction, so a refusal
            // leaves nothing in storage.
            const wrap = await services.freshWrap();
            try {
              await services.keys.replaceDevice({ keys: mine.export(wrap.secret), wrapKey: wrap.key, identity: { accountId: created.account_id, deviceId: created.device_id, email } });
            } finally {
              wrap.secret.fill(0);
            }
          } catch {
            // The account exists now, so this is not "that code didn't work": say what happened.
            throw new ApiFailure("keys_not_saved", 0, KEYS_NOT_SAVED);
          }
          const session = toStored(created, email, name);
          await services.tokens.set(session);
          return session;
        };
        keepKeys = keep;
        return finish();
      },
      resend: () => services.api.emailResend({ signup_id: waiting.signup_id }),
      cancel: release,
    };
  } catch (error) {
    return asFailure(error);
  } finally {
    if (!held) keys?.free();
  }
}

/**
 * Before the account's first real upload (not at sign-up: an account nobody used stays unused on the server) the first device signs
 * the account's protection setting as Standard (sequence 1) and sends it, then verifies its own link. The keys are already saved, so the engine restores them like any later action. It never blocks the
 * sign-up: if anything here fails (the network, a conflict), the account is made and Settings says the level "can't be confirmed on
 * this device", with a way to confirm it. On a conflict (another device got there first) it fetches the head and verifies it: it never
 * signs again on its own.
 */
export async function signStandardProtection(services: AuthServices, session: StoredSession): Promise<boolean> {
  try {
    await services.engine.run(session, async (engine) => {
      const devices = await services.api.devices();
      engine.verifyDevices(devices);
      try {
        const link = await services.api.setProtection(engine.protection.sign("standard", Math.floor(services.now() / 1000)));
        engine.protection.verify({ links: [link], more: false }, devices);
      } catch (e) {
        if (!(e instanceof ApiFailure && e.code === "protection_conflict")) throw e;
        await walkProtection(services, engine, devices);
      }
    });
    return true;
  } catch {
    // Not fatal: see above. False says it did not go through.
    return false;
  }
}

/** What this device knows about the account's protection level after reading the server's chain, for Settings. */
export interface ProtectionReport {
  /** The newest verified setting's sequence, 0 for none. */
  seq: number;
  state: "verified" | "provisional" | "unknown";
  level: ProtectionLevel | null;
  /** Why the walk stopped before the server's head, if it did (the engine's reason). */
  stopped: string | null;
  /** The chain broke the engine's rules: the server showed an older setting than this device verified (`rollback`), or another one at a verified sequence (`fork`). */
  problem: "rollback" | "fork" | null;
  /** The server's newest setting, verified or not: what "Confirm protection level" signs after. */
  head: ProtectionLink | null;
  /** The device that signed the head, if it is still a device of the account (`name`), and whether that is this one. */
  /** Who signed the head: the id is in the signed record; whether the account lists that device is the device list's word. No name is carried, because nothing signs one. */
  signer: { id: string; listed: boolean; thisDevice: boolean } | null;
  /** The head was signed by another device after the setting this device had verified before this read: "Protection was changed on …". */
  changedBy: { id: string } | null;
}

/** Walks the server's chain page by page into the engine. Throws the engine's `protection_rollback` or `protection_fork`. */
async function walkProtection(services: AuthServices, engine: ApprovalEngine, devices: DeviceList): Promise<{ head: ProtectionLink | null; stopped: ProtectionReport["stopped"] }> {
  let from = engine.protection.from();
  let head: ProtectionLink | null = null;
  let stopped: ProtectionReport["stopped"] = null;
  for (let page = 0; page < 100; page++) {
    const chain = await services.api.protectionChain(from);
    head = chain.links.at(-1) ?? head;
    // `stopped` is only in what verifying returns, never in what the engine reports afterwards: the last page says why the walk ended.
    stopped = engine.protection.verify(chain, devices).stopped ?? null;
    if (!chain.more || chain.links.length === 0) break;
    from = chain.links[chain.links.length - 1]!.seq + 1;
  }
  return { head, stopped };
}

/** Reads the server's protection chain and verifies it on this device. Never signs anything. */
export async function readProtection(services: AuthServices, session: StoredSession): Promise<ProtectionReport> {
  const devices = await services.api.devices();
  return services.engine.run(session, async (engine) => {
    engine.verifyDevices(devices);
    const before = engine.protection.level();
    let head: ProtectionLink | null = null;
    let problem: ProtectionReport["problem"] = null;
    let stopped: ProtectionReport["stopped"] = null;
    try {
      ({ head, stopped } = await walkProtection(services, engine, devices));
    } catch (e) {
      const code = e instanceof Error ? e.message.split(":")[0] : "";
      if (code === "protection_rollback") problem = "rollback";
      else if (code === "protection_fork") problem = "fork";
      else throw e;
    }
    const now = engine.protection.level();
    // A rollback or a fork is refused with no change, so the engine still says what it said before: that is not a verified level now.
    const state: ProtectionReport["state"] = problem ? (now.level ? "provisional" : "unknown") : now.state;
    const signerDevice = head ? devices.devices.find((d) => d.id === head!.signer_device_id) : undefined;
    const signer = head ? { id: head.signer_device_id, listed: signerDevice !== undefined, thisDevice: head.signer_device_id === session.deviceId } : null;
    return {
      seq: now.seq,
      state,
      level: now.level ?? null,
      stopped,
      problem,
      head,
      signer,
      // Named only when this device verified that head: a setting it could not check names no one.
      changedBy: !problem && signer && !signer.thisDevice && before.seq > 0 && head!.seq > before.seq && now.seq === head!.seq ? { id: signer.id } : null,
    };
  });
}

/**
 * Signs `level` after the server's newest setting, even one this device could not verify, and sends it. Only for a level the person
 * has just chosen on a screen that says what it does: nothing calls this on its own. On a conflict (another device signed first) it
 * reads the chain again into the engine and throws the engine's `protection_conflict`: the caller shows the new state and the person
 * chooses again, so the next attempt is after the new head and never a blind retry of this one.
 */
export async function confirmProtection(services: AuthServices, session: StoredSession, level: ProtectionLevel, head: ProtectionLink | null): Promise<void> {
  const devices = await services.api.devices();
  const conflict = await services.engine.run(session, async (engine) => {
    engine.verifyDevices(devices);
    const now = Math.floor(services.now() / 1000);
    const body = head ? engine.protection.resign(level, head, now) : engine.protection.sign(level, now);
    try {
      const link = await services.api.setProtection(body);
      engine.protection.verify({ links: [link], more: false }, devices);
      return null;
    } catch (e) {
      if (!(e instanceof ApiFailure && e.code === "protection_conflict")) throw e;
      try {
        await walkProtection(services, engine, devices);
      } catch {
        // The refresh that follows reads and reports it.
      }
      return e;
    }
  });
  if (conflict) throw conflict;
}

/** This browser holds the keys of another account. Signing in to this one would remove them, so the person must agree first. */
export class KeysForAnotherAccount extends Error {
  constructor(
    /** The other account's email with most of it hidden, or null if none was recorded. */
    readonly maskedEmail: string | null,
  ) {
    super(
      maskedEmail
        ? `This browser holds the keys for another Orbyn account (${maskedEmail}). Signing in to a different account removes them from this browser.`
        : "This browser holds the keys for another Orbyn account. Signing in to a different account removes them from this browser.",
    );
    this.name = "KeysForAnotherAccount";
  }
}

/** "sam@example.com" as "s•••@e•••.com": a personal domain would name the owner on a shared browser. */
export function maskEmail(email: string): string {
  const at = email.indexOf("@");
  if (at < 1) return "•••";
  const domain = email.slice(at + 1);
  const dot = domain.lastIndexOf(".");
  const host = dot > 0 ? domain.slice(0, dot) : domain;
  const tld = dot > 0 ? domain.slice(dot) : "";
  return `${email[0]}•••@${host[0] ?? ""}•••${tld}`;
}

/**
 * Signs in. A browser that already holds trusted keys proves it with a signature, so someone
 * guessing passwords cannot use up the owner's attempts. A new browser signs in as a pending device.
 *
 * Keys belong to one account. If the stored keys were made for another email, nothing is sent until
 * the person agrees (`replaceKeys`): then this attempt uses new keys held only in memory, with no
 * proof from the old ones, so the server can't link the two accounts. The stored keys, snapshot and
 * wrapping key are not touched unless the sign-in succeeds; only then are they replaced. A mistyped
 * email or password therefore never costs a trusted device its keys.
 */
export async function signIn(services: AuthServices, input: { email: string; password: string; name?: string; replaceKeys?: boolean }, signal?: AbortSignal): Promise<StoredSession> {
  const generation = services.tokens.getGeneration();
  let committing = false;
  const checkEntry = () => {
    if (!committing && signal?.aborted) throw new DOMException("Account entry cancelled.", "AbortError");
    if (generation !== services.tokens.getGeneration()) throw new ApiFailure("session_changed", 0, "Something went wrong with the sign-in. Try again.");
  };
  const beginCommit = () => {
    checkEntry();
    // Once binding starts, finish that identity and session together rather than reporting a cancellation after replacing keys.
    committing = true;
  };
  const crypto = await accountCrypto(services, signal);
  checkEntry();
  let keys: DeviceKeys | null = null;
  let known = null as DeviceKeys | null;
  /** True while a code step holds this attempt's keys: they are released when it finishes or is cancelled. */
  let holding = false;
  let password: Uint8Array | null = null;
  try {
    const email = emailOrFail(crypto, input.email);
    password = utf8(input.password);
    const saved = await services.keys.loadKeys();
    checkEntry();
    const identity = saved ? await services.keys.loadIdentity() : null;
    checkEntry();
    const foreign = saved !== null && identity?.email !== email;
    if (foreign && !input.replaceKeys) throw new KeysForAnotherAccount(identity?.email ? maskEmail(identity.email) : null);
    if (saved && !foreign) {
      const wrap = await services.wrapSecret();
      try {
        checkEntry();
        known = crypto.deviceKeys.import(saved, wrap);
      } finally {
        wrap.fill(0);
      }
    }
    const pending = crypto.startLogin(password);

    let trusted: { signing_key: string; signed_at: bigint; signature: string } | undefined;
    if (known) {
      const signedAt = Math.floor(services.now() / 1000);
      trusted = {
        signing_key: known.signingKey(),
        signed_at: BigInt(signedAt),
        signature: encodeBytes(known.signTrustedStart(email, pending.request, signedAt)),
      };
    }
    let started: Awaited<ReturnType<AuthServices["api"]["loginStart"]>>;
    let finalization: Uint8Array;
    let registration: PendingRegistration | undefined;
    let rotation: Parameters<AuthServices["api"]["loginFinish"]>[0]["rotation"];
    try {
      if (known) registration = crypto.startRegistration(password);
      started = await services.api.loginStart({
        email, credential_request: encodeBytes(pending.request), trusted_device: trusted,
        ...(registration && { rotation_request: encodeBytes(registration.request) }),
      });
      checkEntry();
      // A wrong password fails here, on the device, and nothing more is sent.
      finalization = crypto.finishLogin(pending, password, decodeBytes(started.credential_response));
      if (known && registration && started.rotation) {
        const version = setupVersion(started.rotation.version);
        const upload = crypto.finishRegistration(registration, password, decodeBytes(started.rotation.registration_response));
        // Match orbyn_auth_client::rotation_message (raw UUID, big-endian i32, raw OPAQUE upload).
        const encodedVersion = new Uint8Array(4);
        new DataView(encodedVersion.buffer).setInt32(0, version, false);
        const message = concat(uuidBytes(started.login_id), encodedVersion, upload);
        rotation = {
          version, registration_upload: encodeBytes(upload),
          signature: encodeBytes(known.sign("orbyn/opaque-rotation/v1", message)),
        };
      }
    } finally {
      registration?.free?.();
      pending.free?.(); // also after a wrong password: the module's memory goes back whatever happened
    }

    keys = known ?? crypto.deviceKeys.create();
    let created: SessionCreated;
    try {
      created = await services.api.loginFinish({
        ...(rotation && { rotation }),
        login_id: started.login_id,
        credential_finalization: encodeBytes(finalization),
        device: describeDevice(keys),
        device_signature: encodeBytes(keys.signLogin(started.login_id)),
      });
    } catch (e) {
      checkEntry();
      if (!(e instanceof ApiFailure && e.code === "second_factor_required")) throw e;
      // Two-factor is on: no session yet. The keys stay in memory for the code step, and the finally below must not release them.
      const held = keys;
      holding = true;
      const loginId = (e.body as Partial<SecondFactorRequired> | null)?.login_id ?? started.login_id;
      const wasKnown = known !== null;
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        signal?.removeEventListener("abort", cancel);
        held.free();
      };
      const cancel = () => { if (!committing) release(); };
      signal?.addEventListener("abort", cancel, { once: true });
      const checkSecond = () => {
        checkEntry();
        if (released) throw new DOMException("Account entry cancelled.", "AbortError");
      };
      throw new SecondFactorNeeded(async (factor) => {
        const body: SecondFactorLogin = { login_id: loginId, code: factor.code ?? null, recovery_code: factor.recoveryCode ?? null };
        try {
          checkSecond();
          const done = await services.api.loginSecondFactor(body);
          checkSecond();
          const session = toStored(done, email, input.name ?? "");
          await bindKeys(services, held, wasKnown, done, email, foreign, { check: checkSecond, beginCommit, session });
          release();
          return session;
        } catch (err) {
          try { checkSecond(); } catch (cancelled) { release(); throw cancelled; }
          // A wrong code leaves the sign-in open for another try; anything else ends it.
          if (!(err instanceof ApiFailure && err.code === "second_factor_failed")) release();
          throw err;
        }
      }, cancel);
    }
    checkEntry();
    const session = toStored(created, email, input.name ?? "");
    await bindKeys(services, keys, known !== null, created, email, foreign, { check: checkEntry, beginCommit, session });
    return session;
  } catch (error) {
    return asFailure(error);
  } finally {
    // The password's bytes are not kept past the sign-in; a code step that follows needs only the keys.
    password?.fill(0);
    // Whichever keys this attempt held (the saved ones opened, or new ones), they go back to the module.
    if (!holding) (keys ?? known)?.free();
  }
}

/**
 * "Confirm it's you" (Planner Designs v73 p-reauth): the engine answers `reauthentication_required` to removing a device, signing
 * out everywhere, turning two-factor off and changing protection unless this session's password sign-in finished in the last ten
 * minutes. The answer does not use up the signed request, so the recovery is a new sign-in with the same device keys (a trusted start,
 * so it needs only the password: no approval and no second-factor code) and then the same request again. The new session replaces
 * this one; the password's bytes are zeroed when the sign-in is done, win or lose.
 */
export async function confirmIdentity(services: AuthServices, session: StoredSession, password: string): Promise<StoredSession> {
  return signIn(services, { email: session.email, password, name: session.name });
}

/**
 * Ties the stored keys and the engine's saved state to the account and device this sign-in gave. New
 * keys are stored. Keys made for another account are replaced, with the old state wiped; the same
 * account under a new device id means the old row was removed, so the saved trust state is wiped.
 */
async function bindKeys(services: AuthServices, keys: DeviceKeys, existing: boolean, created: SessionCreated, email: string, replaceKeys: boolean, entry: { check: () => void; beginCommit: () => void; session: StoredSession }): Promise<void> {
  const checkEntry = entry.check;
  const commit = async (write: () => Promise<void>) => { entry.beginCommit(); await write(); };
  // Under the engine's lock, so no action in another tab is half-way through saving into what is wiped here.
  await services.engine.exclusive(async () => {
    checkEntry();
    const identity = await services.keys.loadIdentity();
    checkEntry();
    const seal = async () => {
      const wrap = await services.wrapSecret();
      try {
        checkEntry();
        await commit(() => services.keys.saveKeys(keys.export(wrap)));
      } finally {
        wrap.fill(0);
      }
    };
    /** Other keys for this device: the old state goes and the new keys and identity arrive in one transaction. */
    const replace = async () => {
      const fresh = await services.freshWrap();
      try {
        checkEntry();
        await commit(() => services.keys.replaceDevice({ keys: keys.export(fresh.secret), wrapKey: fresh.key, identity: { accountId: created.account_id, deviceId: created.device_id, email } }));
      } finally {
        fresh.secret.fill(0);
      }
    };
    if (replaceKeys) {
      // The person agreed to give up the other account's keys, and this sign-in worked: only now.
      await replace();
    } else if (!existing) {
      await commit(() => services.keys.clearSnapshot()); // no keys were here: whatever snapshot there is is not theirs
      checkEntry();
      await seal();
    } else if (identity && identity.accountId !== created.account_id) {
      await replace();
    } else if (!identity || identity.deviceId !== created.device_id) {
      await commit(() => services.keys.clearSnapshot());
    }
    checkEntry();
    await commit(() => services.keys.saveIdentity({ accountId: created.account_id, deviceId: created.device_id, email }));
    checkEntry();
    await services.tokens.set(entry.session);
  });
}

/**
 * Signs this device out. The session is forgotten here even if the server cannot be reached, and the
 * other tabs are told. Then the device is forgotten too: its keys, the engine's saved state (bound to
 * them) and the wrapping key go together. If that fails, the person is told. With `keepDevice` (the
 * person kept their data on this browser) the device stays, so the next sign-in of the same account
 * is this same trusted device; only the session goes.
 */
export async function signOut(services: AuthServices, options: { keepDevice?: boolean } = {}): Promise<void> {
  try {
    await services.api.signOut();
  } catch {
    // Already over, or unreachable: either way this device forgets it.
  }
  await services.tokens.clear();
  services.signedOut.post();
  // Keep on this browser: the device's keys stay with the kept data, so signing back in is the same trusted device (no approval).
  if (options.keepDevice) return;
  try {
    await services.engine.forget();
  } catch {
    throw new ApiFailure("forget_failed", 0, "You’re signed out, but this device’s saved keys couldn’t be removed. Clear this site’s data to be sure.");
  }
}

/**
 * Marks every zone this device holds for rotation before a device is removed: the key the removed device keeps must
 * not open what the account writes next. Written before the removal request and kept when the answer is lost, so an
 * app closed straight after the answer still rotates on its next pass. Returns the zones it added, for a rollback.
 */
async function markRotation(services: AuthServices): Promise<string[]> {
  return services.engine.exclusive(async () => {
    if (!(await services.keys.loadKeys())) return [];
    const state = (await services.keys.loadSyncState()) ?? emptySyncState();
    const pending = state.rotateZones ?? [];
    const added = state.zones.filter((zone) => !pending.includes(zone));
    if (added.length > 0) await services.keys.saveSyncState({ ...state, rotateZones: [...pending, ...added] });
    return added;
  });
}

/** The server refused the removal: the zones it marked are put back as they were. */
async function unmarkRotation(services: AuthServices, added: string[]): Promise<void> {
  if (added.length === 0) return;
  await services.engine.exclusive(async () => {
    const state = await services.keys.loadSyncState();
    if (!state?.rotateZones) return;
    const left = state.rotateZones.filter((zone) => !added.includes(zone));
    const next = { ...state };
    if (left.length === 0) delete next.rotateZones;
    else next.rotateZones = left;
    await services.keys.saveSyncState(next);
  });
}

/**
 * Removes a device. The engine asks for this device's signature over the account, the device, its
 * keys and a removal sequence one above every removal this device has counted. The count lives in
 * the engine's saved state, so it only goes up; the list is counted first, and again afterwards so
 * this removal is counted before the next.
 *
 * A removed device keeps the zone keys it already holds, so the zones are marked first and the next
 * pass rotates them (see `runCycle`). Only a trusted device was ever sent keys; a pending one is
 * removed without touching them.
 */
export async function removeDevice(services: AuthServices, session: StoredSession, device: Device): Promise<void> {
  const list = await services.api.devices();
  const body = await services.engine.run(session, (engine) => {
    engine.verifyDevices(list);
    return engine.signRemoval(device);
  });
  const marked = device.state === "trusted" ? await markRotation(services) : [];
  try {
    await services.api.removeDevice(device.id, body);
  } catch (error) {
    // An answer from the server means nothing was removed; a lost or dropped request may have removed it, so the
    // marking stays and the next pass rotates: fresh keys for a device that still exists are harmless. A network
    // failure is not an answer (`status` 0), so it keeps the marking.
    if (error instanceof ApiFailure && error.status >= 400) await unmarkRotation(services, marked);
    throw error;
  }
  try {
    const after = await services.api.devices();
    await services.engine.run(session, (engine) => void engine.verifyDevices(after));
  } catch {
    // The removal is done; the next one counts it from the list.
  }
}

/**
 * Ends every session of the account, this one too (`DELETE /v1/sessions`). The engine asks for a password sign-in from the last ten minutes
 * (`reauthentication_required`, answered by "Confirm it’s you"), refuses a pending device (`device_not_trusted`) and refuses with
 * `deletion_scheduled` during the seven days of a scheduled deletion. The device itself is not touched: the caller signs out locally and keeps its data.
 */
export async function signOutEverywhere(services: AuthServices): Promise<void> {
  await services.api.signOutEverywhere();
}

/** The ids of the devices this device itself verifies (never the server's word), or null if it can't tell. */
export async function verifiedDevices(services: AuthServices, session: StoredSession, list: DeviceList): Promise<Set<string> | null> {
  try {
    return new Set(await services.engine.run(session, (engine) => engine.verifyDevices(list)));
  } catch {
    return null;
  }
}

/** The time each device last signed for each action, in memory: the engine takes a signature only if it is strictly later than the last one it accepted. */
const lastSigned = new Map<string, number>();

/**
 * The proof the engine wants to change two-factor: this device's own signature, made with its keys opened for the moment. It is
 * signed with the current second, or one past the last time this page signed for the action if that is later (a retry within the
 * same second, or a clock that is behind); `again` forces a later time than the last attempt.
 */
async function manageProof(services: AuthServices, session: StoredSession, action: "enrol" | "confirm" | "disable", code = ""): Promise<{ device_signature: string; signed_at: bigint }> {
  return signedByThisDevice(services, session, action, (keys, signedAt) => keys.signTotpManage(session.accountId, session.deviceId, action, code, signedAt));
}

/** The signature the engine wants to delete the account (`orbyn/account-delete/v1`), made the same way. */
async function deleteProof(services: AuthServices, session: StoredSession): Promise<{ device_signature: string; signed_at: bigint }> {
  return signedByThisDevice(services, session, "delete", (keys, signedAt) => keys.signAccountDelete(session.accountId, session.deviceId, signedAt));
}

/** Opens this device's keys for the moment, picks the time (see `manageProof`) and signs. */
async function signedByThisDevice(
  services: AuthServices,
  session: StoredSession,
  action: string,
  sign: (keys: DeviceKeys, signedAt: number) => Uint8Array,
): Promise<{ device_signature: string; signed_at: bigint }> {
  const saved = await services.keys.loadKeys();
  if (!saved) throw new ApiFailure("device_not_trusted", 403, "This device has no keys, so it can’t prove this request.");
  const wrap = await services.wrapSecret();
  let keys: DeviceKeys;
  try {
    keys = services.crypto().deviceKeys.import(saved, wrap);
  } finally {
    wrap.fill(0);
  }
  try {
    const slot = `${session.deviceId}:${action}`;
    const signedAt = Math.max(Math.floor(services.now() / 1000), (lastSigned.get(slot) ?? 0) + 1);
    lastSigned.set(slot, signedAt);
    return { device_signature: encodeBytes(sign(keys, signedAt)), signed_at: BigInt(signedAt) };
  } finally {
    keys.free();
  }
}

/** A `device_proof_required` is answered once by signing again with a later time (the last one may have been used already), not as a failure. */
async function withProof<T>(send: () => Promise<T>): Promise<T> {
  try {
    return await send();
  } catch (e) {
    if (e instanceof ApiFailure && e.code === "device_proof_required") return send();
    throw e;
  }
}

/** Starts two-factor: a new secret, shown once, pending until a code from it is confirmed. */
export async function enrolTotp(services: AuthServices, session: StoredSession) {
  return withProof(async () => services.api.totpEnrol(await manageProof(services, session, "enrol")));
}

/** Turns two-factor on with a current code; answers the recovery codes, shown once. */
export async function confirmTotp(services: AuthServices, session: StoredSession, code: string) {
  return withProof(async () => services.api.totpConfirm({ code, ...(await manageProof(services, session, "confirm", code)) }));
}

/** Turns two-factor off: this device's signature alone. */
export async function disableTotp(services: AuthServices, session: StoredSession): Promise<void> {
  await withProof(async () => services.api.totpDisable(await manageProof(services, session, "disable")));
}

/**
 * Schedules the account's deletion and answers when it will happen (RFC 3339), seven days away. Nothing is deleted yet: the account
 * works as usual until then and can be cancelled (`cancelDeletion`, or the link in the email). This device signs the request, from
 * a session that signed in in the last ten minutes (an older one is answered `reauthentication_required`), and when
 * the account has two-factor on, a current code or a recovery code goes with it.
 */
export async function scheduleDeletion(services: AuthServices, session: StoredSession, factor: { code?: string; recoveryCode?: string } = {}): Promise<string> {
  const scheduled = await withProof(async () => services.api.scheduleDeletion({ code: factor.code ?? null, recovery_code: factor.recoveryCode ?? null, ...(await deleteProof(services, session)) }));
  return scheduled.deletes_at;
}

/** Cancels a scheduled deletion with this device's signature (a pending device needs a sign-in from the last ten minutes too). */
export async function cancelDeletion(services: AuthServices, session: StoredSession): Promise<void> {
  await withProof(async () =>
    services.api.cancelDeletion(await signedByThisDevice(services, session, "cancel-delete", (keys, signedAt) => keys.signAccountDeleteCancel(session.accountId, session.deviceId, signedAt))),
  );
}
