import { StrictMode } from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../../App";
import { ApproverController } from "../../state/services/pairing";
import { createRig } from "../../testing/authRig";

afterEach(cleanup);

it("keeps polling through Strict Mode replay and resets a comparison on session replacement", async () => {
  const { a, d, counts } = await createRig();
  const approver = new ApproverController(a.services, a.session, d.device);
  const nonce = vi.spyOn(d.services.api, "submitNonce");
  const current = vi.spyOn(d.services.api, "currentDevice");
  const view = render(<StrictMode><App auth={d.services} /></StrictMode>);
  try {
    await screen.findByText(/Waiting for a trusted device/);
    await waitFor(() => expect(current.mock.calls.length).toBeGreaterThan(1));
    void approver.start();
    const code = await screen.findByTestId("approval-code");
    expect(code).toHaveTextContent(/^\d{3} \d{3}$/);
    expect(nonce).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByText("Type the code instead"));
    await userEvent.type(screen.getByLabelText("6-digit code on the other device"), "123");
    await act(async () => {
      await d.services.tokens.set({ ...d.session, expiresAt: "2031-01-01T00:00:00Z" });
    });
    expect(screen.queryByDisplayValue("123")).toBeNull();
    expect(counts.sign).toBe(0);
  } finally {
    view.unmount();
    approver.dispose();
  }
  const count = current.mock.calls.length;
  await new Promise((resolve) => setTimeout(resolve, d.services.poll.maxMs * 3));
  expect(current).toHaveBeenCalledTimes(count);
});
