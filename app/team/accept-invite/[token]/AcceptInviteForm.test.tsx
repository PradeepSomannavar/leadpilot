import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/actions/team/acceptInvite", () => ({ acceptInviteAction: vi.fn() }));

import { acceptInviteAction } from "@/app/actions/team/acceptInvite";

import { AcceptInviteForm } from "./AcceptInviteForm";

const ROTULOS = {
  token: "tok",
  label: "Accept invitation",
  pendingLabel: "Confirming…",
  failureLabel: "FALHA GENERICA",
  planLimitLabel: "LIMITE DO PLANO",
};

describe("AcceptInviteForm", () => {
  it.each([
    ["limite_do_plano", "LIMITE DO PLANO"],
    ["invalid_or_expired", "FALHA GENERICA"],
  ] as const)("%s rejection shows the correct sentence", async (error, esperado) => {
    vi.mocked(acceptInviteAction).mockResolvedValue({ ok: false, error });
    render(<AcceptInviteForm {...ROTULOS} />);
    fireEvent.submit(screen.getByRole("button", { name: "Accept invitation" }).closest("form")!);
    expect((await screen.findByRole("alert")).textContent).toBe(esperado);
  });
});
