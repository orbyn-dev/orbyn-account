import { accountAccess } from "../../core/account/access";
import type { AccountStatus } from "../../generated/AccountStatus";
import type { ApiError } from "../../generated/ApiError";
import type { CancelAccountDeletion } from "../../generated/CancelAccountDeletion";
import type { CancelDeletionByMail } from "../../generated/CancelDeletionByMail";
import type { DeleteAccount } from "../../generated/DeleteAccount";
import type { DeletionScheduled } from "../../generated/DeletionScheduled";
import type { DeleteZone } from "../../generated/DeleteZone";
import type { KeyEnvelopeList } from "../../generated/KeyEnvelopeList";
import type { ProtectionChain } from "../../generated/ProtectionChain";
import type { ProtectionLink } from "../../generated/ProtectionLink";
import type { PutKeyEnvelopes } from "../../generated/PutKeyEnvelopes";
import type { SetProtection } from "../../generated/SetProtection";
import type { UploadChanges } from "../../generated/UploadChanges";
import type { UploadResult } from "../../generated/UploadResult";
import type { Zone } from "../../generated/Zone";
import type { ZoneChanges } from "../../generated/ZoneChanges";
import type { ZoneDeleted } from "../../generated/ZoneDeleted";
import type { ZoneList } from "../../generated/ZoneList";
import type { ApprovalCode } from "../../generated/ApprovalCode";
import type { ApprovalNonce } from "../../generated/ApprovalNonce";
import type { ConfirmApproval } from "../../generated/ConfirmApproval";
import type { RemoveDevice } from "../../generated/RemoveDevice";
import type { PendingApproval } from "../../generated/PendingApproval";
import type { ApprovalCreated } from "../../generated/ApprovalCreated";
import type { CreateApproval } from "../../generated/CreateApproval";
import type { CurrentDevice } from "../../generated/CurrentDevice";
import type { Device } from "../../generated/Device";
import type { DeviceList } from "../../generated/DeviceList";
import type { DeleteUnusedRequest } from "../../generated/DeleteUnusedRequest";
import type { InviteCheck } from "../../generated/InviteCheck";
import type { LoginFinish } from "../../generated/LoginFinish";
import type { LoginStart } from "../../generated/LoginStart";
import type { LoginStarted } from "../../generated/LoginStarted";
import type { EmailResend } from "../../generated/EmailResend";
import type { EmailVerify } from "../../generated/EmailVerify";
import type { RegisterFinish } from "../../generated/RegisterFinish";
import type { RegisterStart } from "../../generated/RegisterStart";
import type { RegisterStarted } from "../../generated/RegisterStarted";
import type { SecondFactorLogin } from "../../generated/SecondFactorLogin";
import type { SessionCreated } from "../../generated/SessionCreated";
import type { SignUpPending } from "../../generated/SignUpPending";
import type { TotpConfirm } from "../../generated/TotpConfirm";
import type { TotpConfirmed } from "../../generated/TotpConfirmed";
import type { TotpDisable } from "../../generated/TotpDisable";
import type { TotpEnrol } from "../../generated/TotpEnrol";
import type { TotpEnrolment } from "../../generated/TotpEnrolment";
import { ApiFailure, plainMessage } from "../../core/account/errors";
import { engineUrl } from "../../lib/engine";

/** How long the status check after a 401 may take before it counts as unreachable. */
export const STATUS_TIMEOUT_MS = 10_000;

export interface AuthApiOptions {
  baseUrl?: string;
  fetch?: typeof fetch;
  /** The session token to send as a Bearer header, if there is one. */
  token: () => string | null;
  /** Called when a signed-in call is answered 401: the session is over. */
  onUnauthorized: () => void;
  /** Called when a call is refused because the account is scheduled for deletion: the screens then show it as paused. */
  onDeletionScheduled?: () => void;
}

/** Typed calls to the engine's account, session and device routes. */
export function createAuthApi(options: AuthApiOptions) {
  const base = () => options.baseUrl ?? engineUrl();
  const doFetch = () => options.fetch ?? fetch;

  /**
   * `keepSession`: this call can be answered 401 with `second_factor_failed` or `device_proof_required`, which are about the request
   * (a wrong code, a signature the engine wouldn't take), not about the session, so they don't end it. Only the three two-factor
   * calls say so; on any other call every 401 ends the session.
   */
  async function call<T>(method: string, path: string, body?: unknown, authed = false, keepSession = false, signal?: AbortSignal, readSuccess?: (response: Response) => T): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers["content-type"] = "application/json";
    const token = options.token();
    if (authed && token) headers.authorization = `Bearer ${token}`;
    let response: Response;
    try {
      response = await doFetch()(`${base()}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? Number(v) : v)),
        ...(path === "/v1/accounts/access" || path.startsWith("/v1/accounts/grants/") || path === "/v1/devices/current" || path === "/v1/oauth/authorize" || path.startsWith("/v1/devices/approval-email") ? {
          credentials: "omit", redirect: "error", cache: "no-store", referrerPolicy: "strict-origin",
        } as const : {}),
        signal,
      });
    } catch {
      throw new ApiFailure("network", 0, plainMessage("network"));
    }
    if (response.ok && readSuccess) {
      if (signal?.aborted || token !== options.token()) throw new ApiFailure("network", 0, plainMessage("network"));
      return readSuccess(response);
    }
    if (response.ok) return (response.status === 204 ? undefined : await response.json()) as T;

    let error: Partial<ApiError> = {};
    try {
      error = (await response.json()) as ApiError;
    } catch {
      // Not our JSON (a proxy's page, say): fall back to the status.
    }
    const code = typeof error.code === "string" ? error.code : response.status === 401 ? "unauthorized" : response.status >= 500 ? "internal" : "invalid_request";
    // A 401 on a signed-in call ends the session, except the answers about the request (see `keepSession`): a wrong code, a missing device
    // signature, and a sign-in that is too old for the request.
    const aboutTheRequest = keepSession && (code === "second_factor_failed" || code === "device_proof_required" || code === "reauthentication_required");
    if (path.startsWith("/v1/devices/approval-email") && (signal?.aborted || token !== options.token())) throw new ApiFailure("network", 0, plainMessage("network"));
    if (authed && token !== options.token()) throw new ApiFailure("network", 0, plainMessage("network"));
    if (authed && response.status === 401 && !aboutTheRequest) options.onUnauthorized();
    if (authed && code === "deletion_scheduled") options.onDeletionScheduled?.();
    const retry = Number(response.headers.get("retry-after"));
    throw new ApiFailure(code, response.status, plainMessage(code), error.message ?? "", error, Number.isFinite(retry) && retry > 0 ? retry : null);
  }

  return {
    accountAccess: (signal: AbortSignal) =>
      call<unknown>("GET", "/v1/accounts/access", undefined, true, false, AbortSignal.any([signal, AbortSignal.timeout(15_000)])).then(accountAccess),
    revokeGrant: (id: string) =>
      call<void>("DELETE", `/v1/accounts/grants/${encodeURIComponent(id)}`, undefined, true, true, AbortSignal.timeout(15_000)),
    authorizeCompute: (redirect: string, challenge: string) =>
      call<{ code: string; expires_in: number }>("POST", "/v1/oauth/authorize", {
        response_type: "code", client_id: "compute-web", redirect_uri: redirect,
        code_challenge: challenge, code_challenge_method: "S256", scope: "compute:read",
      }, true, false, AbortSignal.timeout(15_000)),
    /** Whether an invite code could be used to sign up now. Spends nothing and records nothing: 204, or `invite_invalid`, or 429 `too_many_attempts` after ten failures an hour. */
    inviteCheck: (body: InviteCheck) => call<void>("POST", "/v1/invites/check", body),
    /**
     * Asks for the link that deletes an empty account (Start over). No session. Always 202 whatever the address is, so the answer says
     * nothing about the account; the link is mailed only when the account is unused. 429 `too_many_attempts` for a flood from one network.
     */
    deleteUnusedRequest: (body: DeleteUnusedRequest) => call<unknown>("POST", "/v1/accounts/delete-unused", body),
    registerStart: (body: RegisterStart) => call<RegisterStarted & { setup_version?: number }>("POST", "/v1/accounts/register/start", body),
    /** No account and no session yet: a sign-up waits for the code sent to the address. */
    registerFinish: (body: RegisterFinish & { setup_version?: number }) => call<SignUpPending>("POST", "/v1/accounts/register/finish", body),
    /** The six-digit code from the email: creates the account with the signing-up device trusted, and answers its session. */
    emailVerify: (body: EmailVerify) => call<SessionCreated>("POST", "/v1/accounts/email/verify", body),
    /** A new code for a pending sign-up: three an hour, and the answer is the same whatever the id. */
    emailResend: (body: EmailResend) => call<void>("POST", "/v1/accounts/email/resend", body),
    /** `trusted_device` is the optional proof from a device already trusted on the account. */
    loginStart: (body: LoginStart & { rotation_request?: string }) => call<LoginStarted & { rotation?: { version: number; registration_response: string } }>("POST", "/v1/sessions/login/start", body),
    loginFinish: (body: LoginFinish & { rotation?: { version: number; registration_upload: string; signature: string } }) => call<SessionCreated>("POST", "/v1/sessions/login/finish", body),
    /** The second step of a sign-in the engine answered `second_factor_required`: exactly one of a code and a recovery code. */
    loginSecondFactor: (body: SecondFactorLogin) => call<SessionCreated>("POST", "/v1/sessions/login/second-factor", body),
    /** Two-factor, from a trusted device that signs the request: a new secret, pending until confirmed. Shown once. */
    totpEnrol: (body: TotpEnrol) => call<TotpEnrolment>("POST", "/v1/accounts/totp", body, true, true),
    /** A current code from the pending secret turns two-factor on; answers ten recovery codes, shown once. */
    totpConfirm: (body: TotpConfirm) => call<TotpConfirmed>("POST", "/v1/accounts/totp/confirm", body, true, true),
    /** Turns two-factor off: the trusted device's signature alone, no code. */
    totpDisable: (body: TotpDisable) => call<void>("POST", "/v1/accounts/totp/disable", body, true, true),
    /** Sets the protection level: this device's signature over the next link. 201 with the stored link; 409 `protection_conflict` carries the head in its body. */
    setProtection: (body: SetProtection) => call<ProtectionLink>("POST", "/v1/keychain/protection", body, true),
    /** The signed protection settings from sequence `from`, oldest first (a page of 100; `more` says to ask again). */
    protectionChain: (from: number) => call<ProtectionChain>("GET", `/v1/keychain/protection?from=${from}`, undefined, true),
    /**
     * Schedules the account's deletion (seven days away), from a trusted device that signs the request, from a session that signed in
     * in the last ten minutes, with a second-factor code when the account has one. Answers when it will happen; asking again while
     * one is scheduled answers the same time. A wrong code, a refused signature and a stale sign-in are about the request, not the
     * session, so they don't end it.
     */
    scheduleDeletion: (body: DeleteAccount) => call<DeletionScheduled>("POST", "/v1/accounts/delete", body, true, true),
    /** Cancels a scheduled deletion: a trusted device's signature, or a pending device's with a sign-in from the last ten minutes. */
    cancelDeletion: (body: CancelAccountDeletion) => call<void>("POST", "/v1/accounts/delete/cancel", body, true, true),
    /**
     * Whether an account was deleted, asked without a session (it went with the account): the answer once a tombstone exists, `null`
     * for everything else (404, which never says an account exists). Asked once after a 401; anything else, an unreachable engine
     * included, throws and is read as "not deleted".
     */
    accountStatus: async (accountId: string): Promise<AccountStatus | null> => {
      try {
        // A check that never answers must not hold the landing: after the timeout it is read as unreachable.
        return await call<AccountStatus>("POST", "/v1/accounts/status", { account_id: accountId }, false, false, AbortSignal.timeout(STATUS_TIMEOUT_MS));
      } catch (e) {
        if (e instanceof ApiFailure && e.status === 404) return null;
        throw e;
      }
    },
    /** Cancels it with the token from the email's link. No session; it does nothing else. */
    cancelDeletionByMail: (body: CancelDeletionByMail) => call<void>("POST", "/v1/accounts/delete/cancel-by-mail", body),
    /** Ends this device's session. */
    signOut: () => call<void>("DELETE", "/v1/sessions/current", undefined, true),
    /** Ends every session, this one too; a trusted device only, from a sign-in of the last ten minutes (401 `reauthentication_required` otherwise: about the request, so the session stays), and refused 409 `deletion_scheduled` while a deletion waits. */
    signOutEverywhere: () => call<void>("DELETE", "/v1/sessions", undefined, true, true),
    sendApprovalEmail: (method: "link" | "code", signal: AbortSignal) =>
      call("POST", "/v1/devices/approval-email", { method }, true, false, signal, (response) => {
        const reference = response.headers.get("x-orbyn-support-reference");
        return response.status === 204 && reference && /^[A-Za-z0-9_-]{32}$/.test(reference) ? reference : undefined;
      }),
    verifyApprovalEmail: (code: string, signal: AbortSignal) =>
      call<{ email: string; trusted_devices: number }>("POST", "/v1/devices/approval-email/verify", { code }, true, false, signal),
    devices: () => call<DeviceList>("GET", "/v1/devices", undefined, true),
    currentDevice: (signal?: AbortSignal) => {
      const timeout = AbortSignal.timeout(15_000);
      return call<CurrentDevice>("GET", "/v1/devices/current", undefined, true, false,
        signal ? AbortSignal.any([signal, timeout]) : timeout);
    },
    createApproval: (body: CreateApproval) => call<ApprovalCreated>("POST", "/v1/devices/approvals", body, true),
    /** An approval as either of its devices sees it. */
    approval: (id: string) => call<PendingApproval>("GET", `/v1/devices/approvals/${encodeURIComponent(id)}`, undefined, true),
    /** Step 2, from the new device. */
    submitNonce: (id: string, body: ApprovalNonce) => call<void>("POST", `/v1/devices/approvals/${encodeURIComponent(id)}/nonce`, body, true),
    /** Step 3, from the approver. */
    revealNonce: (id: string, body: ApprovalNonce) => call<void>("POST", `/v1/devices/approvals/${encodeURIComponent(id)}/reveal`, body, true),
    /** Step 4, from the approver, after the person confirmed the digits match. */
    confirmApproval: (id: string, body: ConfirmApproval) => call<void>("POST", `/v1/devices/approvals/${encodeURIComponent(id)}/confirm`, body, true),
    /** Closes the approval, from either device. */
    cancelApproval: (id: string) => call<void>("POST", `/v1/devices/approvals/${encodeURIComponent(id)}/cancel`, undefined, true),
    submitCode: (approvalId: string, body: ApprovalCode) =>
      call<Device>("POST", `/v1/devices/approvals/${encodeURIComponent(approvalId)}/code`, body, true),
    /** The body is the remover's sequence and signature, made by `signRemoval`. */
    // The record store ---------------------------------------------------------------------------
    /** One page of the account's zones, deleted ones included; `after` is the previous page's `next`. */
    zones: (after?: string) => call<ZoneList>("GET", `/v1/zones${after ? `?after=${encodeURIComponent(after)}` : ""}`, undefined, true),
    /** Creates a zone (or brings a deleted one back, empty). */
    createZone: (zone: string) => call<Zone>("PUT", `/v1/zones/${encodeURIComponent(zone)}`, undefined, true),
    deleteZone: (zone: string, body: DeleteZone) => call<ZoneDeleted>("DELETE", `/v1/zones/${encodeURIComponent(zone)}`, body, true),
    /** Changes after `since` (a token, or none to start from the beginning). */
    changes: (zone: string, since?: string, limit = 200) =>
      call<ZoneChanges>("GET", `/v1/zones/${encodeURIComponent(zone)}/changes?limit=${limit}${since ? `&since=${encodeURIComponent(since)}` : ""}`, undefined, true),
    /** Uploads a batch; a 409 `record_changed` comes back as an ApiFailure whose `body` has the conflicts. */
    upload: (zone: string, body: UploadChanges) => call<UploadResult>("POST", `/v1/zones/${encodeURIComponent(zone)}/changes`, body, true),
    keyEnvelopes: () => call<KeyEnvelopeList>("GET", "/v1/keychain/envelopes", undefined, true),
    putKeyEnvelopes: (body: PutKeyEnvelopes) => call<void>("POST", "/v1/keychain/envelopes", body, true),
    /** Needs a password sign-in from the last ten minutes: a stale one is answered 401 `reauthentication_required`, which is about the request (the signed removal is not used up), so the session stays. */
    removeDevice: (id: string, body: RemoveDevice) => call<void>("DELETE", `/v1/devices/${encodeURIComponent(id)}`, body, true, true),
  };
}

export type AuthApi = ReturnType<typeof createAuthApi>;
