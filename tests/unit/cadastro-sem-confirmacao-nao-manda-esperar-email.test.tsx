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

async function preencherEEnviar(comEmpresa = true) {
  const user = userEvent.setup();
  if (comEmpresa) await user.type(screen.getByLabelText(/Company name/i), "Plata Iphones");
  else await user.type(screen.getByLabelText(/Your name/i), "Convidada da Silva");
  await user.type(screen.getByLabelText(/^Email$/i), "dono@plata.test");
  await user.type(screen.getByLabelText(/^Password$/i), "SenhaForte!2026");
  await user.type(screen.getByLabelText(/Confirm password/i), "SenhaForte!2026");
  await user.click(screen.getByRole("button", { name: /Create account/i }));
}

describe("cadastro quando o provedor já abriu a sessão", () => {
  beforeEach(() => {
    replace.mockClear();
    signUp.mockReset();
  });

  it("⭐ sessão já aberta: leva à saída em vez de mandar abrir o e-mail", async () => {
    signUp.mockResolvedValue({ ok: true, sessao_ativa: true });
    render(<SignupForm />);
    await preencherEEnviar();

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/get-started"));
    // A instrução impossível não pode sobrar na tela junto do desvio.
    expect(screen.queryByText(/Enviamos um link de confirmação/i)).toBeNull();
  });

  it("⭐ sessão já aberta COM convite: vai aceitar o convite, não abrir empresa", async () => {
    signUp.mockResolvedValue({ ok: true, sessao_ativa: true });
    render(<SignupForm convite={{ token: "tok-123", email: "convidado@plata.test" }} />);
    await preencherEEnviar(false);

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith("/team/accept-invite/tok-123"),
    );
  });

  it("CONTROLE — confirmação LIGADA: a tela do e-mail continua aparecendo", async () => {
    // Sem este caso, "sempre redireciona" ficaria verde e tiraria da tela a
    // única instrução correta para quem de fato precisa confirmar o e-mail.
    signUp.mockResolvedValue({ ok: true, sessao_ativa: false });
    render(<SignupForm />);
    await preencherEEnviar();

    await waitFor(() =>
      expect(screen.getByText(/We sent a confirmation link to/i)).toBeTruthy(),
    );
    expect(replace).not.toHaveBeenCalled();
  });
});
