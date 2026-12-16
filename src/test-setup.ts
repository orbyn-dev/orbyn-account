import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach } from "vitest";

beforeEach(() => {
  if (typeof document === "undefined") return;
  const instant = userEvent.setup({ delay: null });
  for (const name of Object.keys(instant) as (keyof typeof instant)[]) {
    if (name !== "setup") (userEvent as unknown as Record<string, unknown>)[name] = instant[name];
  }
});

afterEach(() => {
  cleanup();
  if (typeof localStorage !== "undefined") localStorage.clear();
  if (typeof document !== "undefined") document.documentElement.removeAttribute("data-theme");
});

// jsdom has no working <dialog>: showModal/close are absent, so the native-dialog primitives
// (Dialog, and Modal built on it) cannot open or close. These stand-ins match the browser's
// open-state contract closely enough for tests: showModal opens, close shuts and announces.
// Guarded because Node-environment tests (script/wasm checks) load this setup without a DOM.
if (typeof HTMLDialogElement !== "undefined") {
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
}
