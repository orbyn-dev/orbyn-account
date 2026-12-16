import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { AuthServices } from "../../state/services/auth";
import { DeletedAccountScreen } from "./DeletedAccount";

afterEach(cleanup);

it("moves focus to the new heading when the account is gone", () => {
  const services = {
    engine: { exclusive: async (run: () => Promise<void>) => run() },
    keys: { loadIdentity: async () => null, clearDevice: async () => undefined },
  } as unknown as AuthServices;
  render(
    <DeletedAccountScreen
      account={{ accountId: "acc", email: "a@b.co", deletedAt: "2026-12-15T00:00:00Z", phase: "choose", hadCopy: true, file: null }}
      services={services}
      onLeave={() => undefined}
    />,
  );
  expect(screen.getByRole("heading", { name: "This account was deleted" })).toHaveFocus();
});
