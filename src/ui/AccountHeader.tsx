import { engineUrl } from "../lib/engine";

function environment() {
  try {
    const url = new URL(engineUrl());
    if (url.protocol !== "https:" && url.protocol !== "http:") return "Custom";
    if (url.origin === "https://api-staging.orbyn.dev") return "Staging";
    if (url.origin === "https://api.orbyn.dev") return "Production";
    if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return "Local";
    return `Custom · ${url.origin}`;
  } catch {
    return "Custom";
  }
}

export function AccountHeader() {
  return <header className="journey-top">
    <svg aria-hidden="true" width="32" height="32" viewBox="0 0 512 512">
      <circle cx="256" cy="256" r="124.5" fill="none" stroke="currentColor" strokeWidth="29" />
      <circle cx="256" cy="216" r="28" fill="currentColor" />
      <path d="M208 322 A48 48 0 0 1 304 322 Z" fill="currentColor" stroke="currentColor" strokeWidth="14.5" strokeLinejoin="round" />
      <circle cx="167.97" cy="167.97" r="31" fill="var(--logo-accent,#f97316)" />
    </svg>
    Orbyn Account
    <span>{environment()}</span>
  </header>;
}
