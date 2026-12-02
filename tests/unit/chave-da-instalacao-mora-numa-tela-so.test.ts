import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { acharChave, CATALOGO_DA_INSTALACAO } from "@/lib/instalacao/catalogo";

const CREDENTIALS = "app/admin/(protected)/configuracao/page.tsx";
const EMAIL = "app/admin/(protected)/email/page.tsx";

describe("an installation key lives on a single screen", () => {
  it("the catalog assigns ONE screen to each key, and Resend's is the email one", () => {
    const byKey = new Map<string, string>();
    for (const d of CATALOGO_DA_INSTALACAO) {
      expect(byKey.has(d.chave), `chave repetida no catálogo: ${d.chave}`).toBe(false);
      byKey.set(d.chave, d.telaDona ?? "credenciais");
    }
    expect(byKey.get("RESEND_API_KEY")).toBe("email");
    expect(byKey.get("RESEND_FROM_EMAIL")).toBe("email");
    expect(byKey.get("SUPPORT_EMAIL")).toBe("credenciais");
  });

  it("billing keys live on the Billing screen — none in Credentials", () => {
    const ofBilling = CATALOGO_DA_INSTALACAO.filter((d) => d.telaDona === "cobranca")
      .map((d) => d.chave)
      .sort();
    expect(ofBilling).toEqual([
      "ASAAS_API_KEY", "ASAAS_WEBHOOK_TOKEN", "COBRANCA_PROVEDOR", "COBRANCA_TOLERANCIA_DIAS", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET",
    ]);

    for (const key of ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "ASAAS_API_KEY", "ASAAS_WEBHOOK_TOKEN"]) {
      expect(acharChave(key)?.natureza, key).toBe("segredo");
    }
  });

  it("both screens filter by catalog — none mention key names", () => {
    for (const screen of [CREDENTIALS, EMAIL]) {
      const source = readFileSync(screen, "utf8");
      const withoutProse = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
      const citadas = CATALOGO_DA_INSTALACAO.filter((d) => withoutProse.includes(d.chave)).map(
        (d) => d.chave,
      );
      expect(
        citadas,
        `${screen} cita nome de chave no código. A tela tem de perguntar ao catálogo ` +
          "(`telaDona`); lista escrita à mão é como a mesma chave volta a aparecer em duas " +
          "telas sem ninguém ver.",
      ).toEqual([]);
      expect(
        withoutProse.includes("telaDona"),
        `${screen} não filtra por \`telaDona\` — sem o filtro, a tela mostra o catálogo inteiro`,
      ).toBe(true);
    }
  });
});
