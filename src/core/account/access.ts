export interface Grant {
  id: string;
  client_id: string;
  origin: string;
  scope: string;
  expires_at: string;
  device_id: string;
}
export interface AccountSession {
  id: string;
  device_id: string;
  current: boolean;
  last_seen_at: string;
  expires_at: string;
}
export interface AccountAccess {
  grants: Grant[];
  sessions: AccountSession[];
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const timestamp = (value: unknown) => text(value) && Number.isFinite(Date.parse(value));
function entry(value: unknown): value is Record<string, unknown> {
  return record(value) && text(value.id) && /^[a-zA-Z0-9_-]+$/.test(value.id) && text(value.device_id) && timestamp(value.expires_at);
}
function grant(value: unknown): value is Grant {
  return entry(value) && text(value.client_id) && text(value.scope) && text(value.origin) &&
    new URL(value.origin).origin === value.origin;
}
function session(value: unknown): value is AccountSession {
  return entry(value) && typeof value.current === "boolean" && timestamp(value.last_seen_at);
}

export function accountAccess(value: unknown): AccountAccess {
  if (!record(value) || !Array.isArray(value.grants) || !value.grants.every(grant) ||
      !Array.isArray(value.sessions) || !value.sessions.every(session) ||
      new Set(value.grants.map((g) => g.id)).size !== value.grants.length ||
      new Set(value.sessions.map((s) => s.id)).size !== value.sessions.length) {
    throw new Error("Invalid account access response");
  }
  return { grants: value.grants, sessions: value.sessions };
}
