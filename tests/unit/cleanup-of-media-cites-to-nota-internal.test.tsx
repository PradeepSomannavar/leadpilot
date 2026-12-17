import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { TenantForm } from "@/app/app/settings/tenant/_form";
import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";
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

function screenLocal(locale: "en" = "en", enforced = false) {
  render(
    <IdiomaProvider locale={locale}>
      <TenantForm initial={{ ...BASE, media_retention_enforced: enforced }} />
    </IdiomaProvider>,
  );
}

const PHRASE_CONFIRM = "When you turn this on, message media and internal-note attachments older than {n} days will start being deleted.";

describe("confirmation of turning on cleaning cites internal note attachment", () => {
  it("confirm mentions the internal note, not just the message media", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    screenLocal("en", false);

    const key = document.getElementById("media_retention_enforced");
    expect(key, "o interruptor da limpeza precisa estar na tela").toBeTruthy();
    fireEvent.click(key as Element);

    expect(confirm, "o confirm precisa ser chamado").toHaveBeenCalledTimes(1);
    const call = confirm.mock.calls[0];
    const text = String(call?.[0] ?? "");
    expect(text).toContain("When you turn this on, message media and internal-note attachments older than 90 days will start being deleted.");
    expect(text).toContain("90");

    expect(text).not.toBe(
      "Ao ligar, a mídia de mensagem com mais de 90 dias começará a ser apagada.",
    );
    confirm.mockRestore();
  });

  it("the STATUS (off) phrase also cites the internal note", () => {
    screenLocal("en", false);
    const paragraph = screen
      .getAllByText(/Off:/)
      .map((n) => n.textContent ?? "")
      .join(" ");
    expect(paragraph).toContain("internal-note attachments");
  });

  it("the STATE (on) phrase also cites the internal note", () => {
    screenLocal("en", true);
    const paragraph = screen
      .getAllByText(/On:/)
      .map((n) => n.textContent ?? "")
      .join(" ");
    expect(paragraph).toContain("internal-note attachments");
  });
});
