import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { TenantForm } from "@/app/app/settings/tenant/_form";
import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";
import type { TenantInput } from "@/lib/schemas/settings";

vi.mock("@/app/actions/settings/updateTenant", () => ({
  updateTenant: vi.fn(async () => ({ ok: true })),
}));

const BASE: TenantInput = {
  display_name: "Business",
  legal_name: "Empresa Lda",
  cnpj: null,
  timezone: "Europe/Lisbon",
  locale: "en",
  currency: "EUR",
  media_retention_days: 90,
  media_retention_enforced: false,
  dpo_email: null,
  privacy_policy_url: null,
};

function tela(locale: "en" = "en", enforced = false) {
  render(
    <IdiomaProvider locale={locale}>
      <TenantForm initial={{ ...BASE, media_retention_enforced: enforced }} />
    </IdiomaProvider>,
  );
}

const FRASE_CONFIRM = "When you turn this on, message media and internal-note attachments older than {n} days will start being deleted.";

describe("a confirmação de ligar a limpeza cita o anexo de nota interna", () => {
  it("o confirm menciona a nota interna, não só a mídia de mensagem", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    tela("en", false);

    const chave = document.getElementById("media_retention_enforced");
    expect(chave, "o interruptor da limpeza precisa estar na tela").toBeTruthy();
    fireEvent.click(chave as Element);

    expect(confirm, "o confirm precisa ser chamado").toHaveBeenCalledTimes(1);
    const chamada = confirm.mock.calls[0];
    const texto = String(chamada?.[0] ?? "");
    expect(texto).toContain("When you turn this on, message media and internal-note attachments older than 90 days will start being deleted.");
    expect(texto).toContain("90");
    // a frase velha subdeclarava — não pode voltar
    expect(texto).not.toBe(
      "Ao ligar, a mídia de mensagem com mais de 90 dias começará a ser apagada.",
    );
    confirm.mockRestore();
  });

  it("a frase de ESTADO (desligado) também cita a nota interna", () => {
    tela("en", false);
    const paragrafo = screen
      .getAllByText(/Off:/)
      .map((n) => n.textContent ?? "")
      .join(" ");
    expect(paragrafo).toContain("internal-note attachments");
  });

  it("a frase de ESTADO (ligado) também cita a nota interna", () => {
    tela("en", true);
    const paragrafo = screen
      .getAllByText(/On:/)
      .map((n) => n.textContent ?? "")
      .join(" ");
    expect(paragrafo).toContain("internal-note attachments");
  });
});
