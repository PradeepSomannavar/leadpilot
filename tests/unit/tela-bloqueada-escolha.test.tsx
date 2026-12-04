import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { definir: setValue, toastFalso: toastFalse } = vi.hoisted(() => ({
  definir: vi.fn(),
  toastFalso: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/app/actions/settings/definirConteudoNaTelaBloqueada", () => ({
  definirConteudoNaTelaBloqueada: setValue,
}));
vi.mock("sonner", () => ({ toast: toastFalse }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (key: string) => key }));

import { EscolhaDaTelaBloqueada } from "@/app/app/settings/notifications/_tela-bloqueada-escolha";

const radio = (v: string) => screen.getByTestId(`tela-bloqueada-${v}`) as HTMLInputElement;

beforeEach(() => vi.clearAllMocks());

describe("EscolhaDaTelaBloqueada", () => {
  it("Those who are not admins see the value in effect, without being able to change it", () => {
    render(<EscolhaDaTelaBloqueada valorInicial="nome" podeEditar={false} />);
    expect(radio("nome").checked).toBe(true);
    expect(screen.getByRole("group")).toBeDisabled();
    expect(screen.getByText("An administrator decides.")).toBeTruthy();
  });

  it("the admin changes and the screen confirms", async () => {
    setValue.mockResolvedValue({ ok: true, valor: "oculto", mudou: true });
    render(<EscolhaDaTelaBloqueada valorInicial="nome" podeEditar />);
    fireEvent.click(radio("oculto"));
    await waitFor(() => expect(toastFalse.success).toHaveBeenCalledWith("Saved"));
    expect(setValue).toHaveBeenCalledWith("oculto");
    expect(radio("oculto").checked).toBe(true);
  });

  it("recording error returns to the previous value and tells the reason", async () => {
    setValue.mockResolvedValue({ ok: false, erro: "mfa" });
    render(<EscolhaDaTelaBloqueada valorInicial="nome" podeEditar />);
    fireEvent.click(radio("nome_e_previa"));
    await waitFor(() =>
      expect(toastFalse.error).toHaveBeenCalledWith("Confirm two-step verification in this session."),
    );
    expect(radio("nome").checked).toBe(true);
  });


  it("says it applies to cell phones and computers", () => {
    render(<EscolhaDaTelaBloqueada valorInicial="nome" podeEditar={false} />);
    expect(screen.getByRole("heading", { name: "What alerts show outside the app" })).toBeTruthy();
    expect(
      screen.getByText(
        "Applies to the locked phone screen and computer notifications, for the whole company. Only administrators can change it.",
      ),
    ).toBeTruthy();
  });
});
