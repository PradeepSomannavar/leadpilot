import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const requestPasswordReset = vi.fn();
vi.mock("@/app/actions/auth/requestPasswordReset", () => ({
  requestPasswordReset: (...args: unknown[]) => requestPasswordReset(...args),
}));

import { ForgotPasswordForm } from "@/components/auth/ForgotPasswordForm";

const NOTICE_NEW = /Password recovery isn't available in this installation/i;
const GENERIC = /Couldn't send the email\. Please try again/i;

async function send(email = "dono@revenda.test") {
  const user = userEvent.setup();
  render(<ForgotPasswordForm />);
  await user.type(screen.getByLabelText(/^Email$/i), email);
  await user.click(screen.getByRole("button", { name: /Send reset link/i }));
}

beforeEach(() => {
  requestPasswordReset.mockReset();
  cleanup();
});

describe("the forgot password screen", () => {
  it("⭐ without SMTP: the warning says that the installation does not send emails, and does not tell you to try again", async () => {
    requestPasswordReset.mockResolvedValue({ ok: false, error: "smtp_not_configured" });

    await send();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(NOTICE_NEW);
    expect(alert.textContent, "mandar repetir um gesto que nunca funciona").not.toMatch(
      /Tente novamente/i,
    );
    expect(alert.textContent).toMatch(/without SMTP or Resend set up in the CRM/);
    expect(alert.textContent).not.toMatch(/e-mail nenhum|serviço de login/);
  });

  it("⭐ CONTROL — request_failed (has SMTP): the generic continues as it was", async () => {
    requestPasswordReset.mockResolvedValue({ ok: false, error: "request_failed" });

    await send();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(GENERIC);
    expect(alert.textContent).not.toMatch(NOTICE_NEW);
  });

  it("CONTROL — rate_limited: the turnstile keeps telling the turnstile", async () => {
    requestPasswordReset.mockResolvedValue({ ok: false, error: "rate_limited" });

    await send();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/Too many attempts/i);
    expect(alert.textContent).not.toMatch(NOTICE_NEW);
  });

  it("CONTROL — success: 'check your email' panel does not change", async () => {
    requestPasswordReset.mockResolvedValue({ ok: true });

    await send();

    await waitFor(() => expect(screen.getByText(/Check your email/i)).toBeTruthy());
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
