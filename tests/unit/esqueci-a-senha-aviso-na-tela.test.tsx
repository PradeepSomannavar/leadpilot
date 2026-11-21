import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const requestPasswordReset = vi.fn();
vi.mock("@/app/actions/auth/requestPasswordReset", () => ({
  requestPasswordReset: (...args: unknown[]) => requestPasswordReset(...args),
}));

import { ForgotPasswordForm } from "@/components/auth/ForgotPasswordForm";

const AVISO_NOVO = /Password recovery isn't available in this installation/i;
const GENERICO = /Couldn't send the email\. Please try again/i;

async function enviar(email = "dono@revenda.test") {
  const user = userEvent.setup();
  render(<ForgotPasswordForm />);
  await user.type(screen.getByLabelText(/^Email$/i), email);
  await user.click(screen.getByRole("button", { name: /Send reset link/i }));
}

beforeEach(() => {
  requestPasswordReset.mockReset();
  cleanup();
});

describe("a tela de esqueci a senha", () => {
  it("⭐ sem SMTP: o aviso diz que a instalação não envia e-mail, e não manda tentar de novo", async () => {
    requestPasswordReset.mockResolvedValue({ ok: false, error: "smtp_not_configured" });

    await enviar();

    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).toMatch(AVISO_NOVO);
    expect(alerta.textContent, "mandar repetir um gesto que nunca funciona").not.toMatch(
      /Tente novamente/i,
    );
    expect(alerta.textContent).toMatch(/without SMTP or Resend set up in the CRM/);
    expect(alerta.textContent).not.toMatch(/e-mail nenhum|serviço de login/);
  });

  it("⭐ CONTROLE — request_failed (tem SMTP): o genérico continua como estava", async () => {
    requestPasswordReset.mockResolvedValue({ ok: false, error: "request_failed" });

    await enviar();

    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).toMatch(GENERICO);
    expect(alerta.textContent).not.toMatch(AVISO_NOVO);
  });

  it("CONTROLE — rate_limited: a catraca continua dizendo a catraca", async () => {
    requestPasswordReset.mockResolvedValue({ ok: false, error: "rate_limited" });

    await enviar();

    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).toMatch(/Too many attempts/i);
    expect(alerta.textContent).not.toMatch(AVISO_NOVO);
  });

  it("CONTROLE — sucesso: o painel de 'verifique seu e-mail' não muda", async () => {
    requestPasswordReset.mockResolvedValue({ ok: true });

    await enviar();

    await waitFor(() => expect(screen.getByText(/Check your email/i)).toBeTruthy());
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
