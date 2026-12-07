/** The engine's address. `VITE_ENGINE_URL` sets it; local development falls back to the local engine. */
export function engineUrl(): string {
  return import.meta.env.VITE_ENGINE_URL ?? "http://127.0.0.1:8080";
}

/** The engine's address when one is configured for this build (VITE_ENGINE_URL), otherwise null. */
export function configuredEngine(): string | null {
  const url = import.meta.env.VITE_ENGINE_URL;
  return typeof url === "string" && url.trim() !== "" ? url.replace(/\/+$/, "") : null;
}
