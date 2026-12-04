import { describe, expect, it } from "vitest";

import type { OutputBranding } from "@/lib/branding/saida";

import { buildEmailDaCobranca } from "./cobranca";

const BRAND: OutputBranding = {
  nome: "Revenda <Teste>", logoUrl: null, accent: "#336699", accentFg: "#ffffff", origens: { nome: "padrao", cor: "padrao" },
};

describe("Billing email", () => {
  it("⭐ Title in subject, escaped text and payment button", () => {
    const e = buildEmailDaCobranca({
      titulo: "Não identificamos o pagamento de 05/10",
      corpo: "Pague <já>",
      marca: BRAND,
      botao: { rotulo: "Pay now", href: "https://invoice.stripe.com/i/abc" },
      rodape: "You receive this alert because you manage this company.",
      idioma: "en",
    });
    expect(e.subject).toBe("Não identificamos o pagamento de 05/10 — Revenda <Teste>");
    expect(e.html).toContain("Pague &lt;já&gt;");
    expect(e.html).toContain('href="https://invoice.stripe.com/i/abc"');
    expect(e.html).not.toContain("<img");
    expect(e.text).toContain("https://invoice.stripe.com/i/abc");
  });

  it("Without a button, only text", () => {
    const e = buildEmailDaCobranca({ titulo: "t", corpo: "c", marca: BRAND, botao: null, rodape: "r", idioma: "en" });
    expect(e.html).not.toContain("<a ");
  });
});
