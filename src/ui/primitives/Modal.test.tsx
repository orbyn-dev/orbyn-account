import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { Modal } from "./Modal";

it("renders a native dialog labelled by its aria-label and closes on Escape (cancel)", () => {
  const onClose = vi.fn();
  render(<Modal label="Sign out" onClose={onClose}><p>body</p></Modal>);
  const dialog = screen.getByRole("dialog", { name: "Sign out" });
  expect(dialog.tagName).toBe("DIALOG");
  expect(dialog).toHaveAttribute("open");
  fireEvent(dialog, new Event("cancel", { cancelable: true }));
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("closes on a backdrop tap but not on a click inside the dialog, and returns focus to the opener", async () => {
  const opener = document.createElement("button");
  opener.textContent = "Open";
  document.body.appendChild(opener);
  opener.focus();
  const onClose = vi.fn();
  const { unmount } = render(<Modal label="New sign-in" onClose={onClose}><p>inside</p></Modal>);
  const dialog = screen.getByRole("dialog");
  await userEvent.click(screen.getByText("inside"));
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(dialog);
  expect(onClose).toHaveBeenCalledTimes(1);
  unmount();
  expect(document.activeElement).toBe(opener);
  opener.remove();
});
