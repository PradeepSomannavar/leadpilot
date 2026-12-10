import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/actions/auth/requestPasswordReset", () => ({ requestPasswordReset: vi.fn() }));

import { ForgotPasswordForm } from "@/components/auth/ForgotPasswordForm";
import { translate } from "@/lib/i18n/dicionario";
import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";

afterEach(cleanup);

describe("recuperação de senha", () => {

  it("em português, como antes: « Email »", () => {
    render(<IdiomaProvider locale="pt-BR"><ForgotPasswordForm /></IdiomaProvider>);
    expect(screen.getByLabelText("Email")).toBeTruthy();
  });
});
