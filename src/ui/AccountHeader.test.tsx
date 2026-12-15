import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AccountHeader } from "./AccountHeader";

afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

it.each([
  ["http://localhost:8080", "Local"],
  ["http://127.0.0.1:8080", "Local"],
  ["https://api-staging.orbyn.dev/", "Staging"],
  ["https://api.orbyn.dev", "Production"],
  ["http://api.orbyn.dev", "Custom · http://api.orbyn.dev"],
  ["https://api.orbyn.dev.example.test/path", "Custom · https://api.orbyn.dev.example.test"],
  ["https://api.orbyn.dev:8443", "Custom · https://api.orbyn.dev:8443"],
  ["https://api.orbyn.dev@custom.test", "Custom · https://custom.test"],
  ["invalid", "Custom"],
])("labels the configured Engine origin %s", (url, expected) => {
  vi.stubEnv("VITE_ENGINE_URL", url);
  render(<AccountHeader />);
  expect(screen.getByText(expected)).toBeVisible();
});
