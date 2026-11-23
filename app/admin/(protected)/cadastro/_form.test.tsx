import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const { updateSignupMode } = vi.hoisted(() => ({ updateSignupMode: vi.fn() }));
vi.mock("@/app/actions/settings/updateSignupMode", () => ({ updateSignupMode }));

import { FormularioDeCadastro } from "./_form";

describe("FormularioDeCadastro — rejects admin writes", () => {
  it.each([
    ["forbidden_scope", "Your access to platform administration is read-only."],
    ["mfa_required", "Confirm two-step verification in this session."],
  ])("%s → mostra o motivo e desfaz o interruptor", async (codigo, frase) => {
    updateSignupMode.mockResolvedValue({ ok: false, error: codigo });
    render(<FormularioDeCadastro modoInicial="aberto" />);
    const chave = screen.getByRole("switch", { name: "Sign-up by invite only" });
    fireEvent.click(chave);
    expect(await screen.findByText(frase)).toBeInTheDocument();
    await waitFor(() => expect(chave).toHaveAttribute("aria-checked", "false"));
  });

  it("a common failure keeps the generic message", async () => {
    updateSignupMode.mockResolvedValue({ ok: false, error: "write_failed" });
    render(<FormularioDeCadastro modoInicial="aberto" />);
    fireEvent.click(screen.getByRole("switch", { name: "Sign-up by invite only" }));
    expect(await screen.findByText("Couldn't save. Try again in a moment.")).toBeInTheDocument();
  });
});
