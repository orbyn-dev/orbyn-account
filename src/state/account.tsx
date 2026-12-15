import { askWhetherDeleted } from "../data/account/deletedAccount";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import type { StoredSession } from "../data/account/keyStore";
import { setSessionToken } from "../data/account/session";
import { signOut as signOutFlow } from "./services/flows";
import { holdMemoryOnly } from "../lib/browserStorage";
import { forgetProtectionNotice } from "./protectionNotice";
import type { AuthServices } from "./services/auth";
import { cryptoLoad } from "./crypto";

export type AuthStatus =
  /** Reading the saved session. */
  | "loading"
  /** Signed out: show the sign-in / sign-up screen. */
  | "landing"
  /** Signed in, but this device waits for a trusted one to approve it. */
  | "pending"
  | "signedIn";

export type AuthScreen = "landing" | "signup" | "signin" | "cant";

interface AuthApiValue {
  services: AuthServices;
  status: AuthStatus;
  session: StoredSession | null;
  /** The sign-in screens open as an overlay, or null. */
  overlay: AuthScreen | null;
  openAuth: (screen?: AuthScreen) => void;
  closeAuth: () => void;
  signOut: (options?: { keepDevice?: boolean }) => Promise<void>;
  /** Something that went wrong while signing out, to show. */
  problem: string | null;
  bootstrapProblem: string | null;
  retryBootstrap: () => void;
  /** The account's keys and session are held in this tab's memory only, because this browser would not store them. */
  keysInMemory: boolean;
  /** The person went on with the keys held in this tab only: they sign in again next time. */
  memoryAccepted: boolean;
  acceptMemoryOnly: () => void;
}

const AuthContext = createContext<AuthApiValue | null>(null);

export function AuthProvider({ services, children }: { services: AuthServices | null; children: ReactNode }) {
  const [loadedServices, setLoadedServices] = useState<AuthServices | null>(null);
  const loaded = services === null || loadedServices === services;
  const [overlay, setOverlay] = useState<AuthScreen | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [bootstrapError, setBootstrapError] = useState<{ services: AuthServices; message: string } | null>(null);
  const [bootstrapAttempt, setBootstrapAttempt] = useState(0);
  const bootstrapProblem = bootstrapError?.services === services ? bootstrapError.message : null;
  const retryBootstrap = useCallback(() => {
    setBootstrapError(null);
    setBootstrapAttempt((attempt) => attempt + 1);
  }, []);
  const [accepted, setAccepted] = useState(false);
  const none = useMemo(() => ({ subscribe: () => () => undefined, get: () => null as StoredSession | null }), []);
  const session = useSyncExternalStore(services ? services.tokens.subscribe : none.subscribe, services ? services.tokens.getSession : none.get);
  const noMemory = useMemo(() => ({ subscribe: () => () => undefined, get: () => false }), []);
  const keysInMemory = useSyncExternalStore(services ? services.keys.subscribe : noMemory.subscribe, services ? () => services.keys.inMemory : noMemory.get);

  useEffect(() => {
    if (!services) return;
    let live = true;
    let finished = false;
    let stopRetry: () => void = () => undefined;
    let stopSession: () => void = () => undefined;
    const finish = async () => {
      if (!live || finished) return;
      finished = true;
      stopRetry();
      stopSession();
      if (!services.tokens.getSession()) {
        const identity = await services.keys.loadIdentity().catch(() => null);
        if (live && identity?.email) void askWhetherDeleted(services.api, { accountId: identity.accountId, email: identity.email }, services.keys.inMemory);
      }
      if (live) setLoadedServices(services);
    };
    void services.ready
      .then(() => (live ? services.tokens.load(services.now()) : undefined))
      .then(async () => {
        if (!live) return;
        // A saved grant alone must never mount the protected account portal.
        const saved = services.tokens.getSession();
        if (saved) {
          const current = await services.api.currentDevice().catch(() => null);
          if (!live) return;
          if (saved === services.tokens.getSession()) {
            const device = current?.device;
            if (!device?.current || device.id !== saved.deviceId || (device.state !== "pending" && device.state !== "trusted")) {
              throw new Error("Couldn’t confirm this device. Check your connection and try again.");
            }
            if (saved.deviceState !== device.state) await services.tokens.update({ deviceState: device.state });
          }
        }
        if (!live) return;
        if (services.tokens.getSession()) {
          stopSession = services.tokens.subscribe(() => {
            if (!services.tokens.getSession()) void finish();
          });
          try {
            await services.ensureCrypto();
          } catch {
            if (!live || finished) return;
            stopRetry = cryptoLoad.subscribe(() => {
              if (cryptoLoad.get() === "ready") void finish();
            });
            return;
          }
        }
        await finish();
      })
      .catch((error: unknown) => {
        if (live) setBootstrapError({ services, message: error instanceof Error ? error.message : "Couldn’t open this device’s storage." });
      });
    return () => {
      live = false;
      stopRetry();
      stopSession();
    };
  }, [services, bootstrapAttempt]);

  useEffect(() => (keysInMemory ? holdMemoryOnly() : undefined), [keysInMemory]);

  useEffect(() => {
    if (!services) return;
    return services.signedOut.listen(() => void services.tokens.clear());
  }, [services]);

  const engineToken = loaded && session?.deviceState === "trusted" ? session.token : null;
  useEffect(() => {
    setSessionToken(engineToken);
    return () => setSessionToken(null);
  }, [engineToken]);

  const status: AuthStatus = !services
    ? "landing"
    : !loaded
      ? "loading"
      : session
        ? session.deviceState === "pending"
          ? "pending"
          : "signedIn"
        : "landing";

  const value = useMemo<AuthApiValue | null>(() => {
    if (!services) return null;
    return {
      services,
      status,
      session,
      overlay,
      openAuth: (screen = "signin") => setOverlay(screen),
      closeAuth: () => setOverlay(null),
      problem,
      bootstrapProblem,
      retryBootstrap,
      keysInMemory,
      memoryAccepted: accepted && keysInMemory,
      acceptMemoryOnly: () => setAccepted(true),
      signOut: async (options) => {
        setProblem(null);
        const accountId = session?.accountId;
        try {
          await signOutFlow(services, { keepDevice: options?.keepDevice });
        } catch (e) {
          setProblem(e instanceof Error ? e.message : "Signing out didn’t finish.");
        }
        if (accountId) forgetProtectionNotice(accountId);
        setOverlay(null);
      },
    };
  }, [services, status, session, overlay, problem, bootstrapProblem, retryBootstrap, keysInMemory, accepted]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthApiValue | null {
  return useContext(AuthContext);
}
