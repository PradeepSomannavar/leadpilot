import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { SignupForm } from "@/components/auth/SignupForm";

const replace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn() }),
}));

const signUp = vi.fn();
vi.mock("@/app/actions/auth/signUp", () => ({ signUp: (...a: unknown[]) => signUp(...a) }));

async function fillESend(withCompany = true) {
  const user = userEvent.setup();
  if (withCompany) await user.type(screen.getByLabelText(/Company name/i), "Plata Iphones");
  else await user.type(screen.getByLabelText(/Your name/i), "Convidada da Silva");
  await user.type(screen.getByLabelText(/^Email$/i), "dono@plata.test");
  await user.type(screen.getByLabelText(/^Password$/i), "SenhaForte!2026");
  await user.type(screen.getByLabelText(/Confirm password/i), "SenhaForte!2026");
  await user.click(screen.getByRole("button", { name: /Create account/i }));
}

describe("registration when the provider has already opened the session", () => {
  beforeEach(() => {
    replace.mockClear();
    signUp.mockReset();
  });

  it("⭐ session already open: takes you to the exit instead of having to open the email", async () => {
    signUp.mockResolvedValue({ ok: true, sessao_ativa: true });
    render(<SignupForm />);
    await fillESend();

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/get-started"));

    expect(screen.queryByText(/Enviamos um link de confirmação/i)).toBeNull();
  });

  it("⭐ session already open WITH invitation: will accept the invitation, not open a company", async () => {
    signUp.mockResolvedValue({ ok: true, sessao_ativa: true });
    render(<SignupForm convite={{ token: "tok-123", email: "convidado@plata.test" }} />);
    await fillESend(false);

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith("/team/accept-invite/tok-123"),
    );
  });

  it("CONTROL — confirmation ON: the email screen continues to appear", async () => {


    signUp.mockResolvedValue({ ok: true, sessao_ativa: false });
    render(<SignupForm />);
    await fillESend();

    await waitFor(() =>
      expect(screen.getByText(/We sent a confirmation link to/i)).toBeTruthy(),
    );
    expect(replace).not.toHaveBeenCalled();
  });
});
