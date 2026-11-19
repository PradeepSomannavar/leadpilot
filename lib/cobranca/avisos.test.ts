import { describe, expect, it } from "vitest";

import { diaEMes, textoDoAviso } from "./avisos";

/**
 * As frases da régua (spec §7d). A data sai no FUSO da empresa: formatada em
 * UTC, "venceu em 05/10" viraria 06/10 para quem venceu às 23 h em São Paulo.
 */
const MEIA_NOITE_E_MEIA_UTC = new Date("2026-10-06T02:30:00Z");
const SP = "America/Sao_Paulo";

describe("diaEMes", () => {
  it("⭐ a data sai no fuso da empresa: 02:30 UTC de 06/10 é 05/10 em São Paulo", () => {
    expect(diaEMes(MEIA_NOITE_E_MEIA_UTC, "en", SP)).toBe("05/10");
    expect(diaEMes(MEIA_NOITE_E_MEIA_UTC, "en", "UTC")).toBe("06/10");
  });

  it("fuso inválido gravado na empresa (ou nenhum) cai no de São Paulo", () => {
    expect(diaEMes(MEIA_NOITE_E_MEIA_UTC, "en", "Marte/Olimpo")).toBe("05/10");
    expect(diaEMes(MEIA_NOITE_E_MEIA_UTC, "en", null)).toBe("05/10");
  });
});

describe("textoDoAviso", () => {
  const base = { data: MEIA_NOITE_E_MEIA_UTC, idioma: "en" as const, fuso: SP };

  it.each([
    ["trial_acabando", "teste", "info", "Your free trial ends on 05/10"],
    ["venceu", "atraso", "warn", "We haven't detected the payment for 05/10"],
    ["venceu", "teste", "warn", "Your free trial ended on 05/10"],
    ["suspende_em_breve", "atraso", "critical", "Your account will be suspended on 05/10"],
    ["suspende_em_breve", "teste", "critical", "Your account will be suspended on 05/10"],
    ["suspensa", "atraso", "critical", "Account suspended for non-payment"],
    ["suspensa", "teste", "critical", "Account suspended: the free trial ended"],
    ["liberada", "atraso", "info", "Your account has been released"],
  ] as const)("%s (%s) → %s: %s", (assunto, origem, severidade, titulo) => {
    const texto = textoDoAviso(assunto, { ...base, origem });
    expect(texto.titulo).toBe(titulo);
    expect(texto.severidade).toBe(severidade);
    expect(texto.corpo.length).toBeGreaterThan(20);
  });

  it("quem cancelou lê que precisa assinar de novo, e não que o pagamento falhou", () => {
    expect(textoDoAviso("suspende_em_breve", { ...base, origem: "cancelamento" }).corpo).toBe(
      "You canceled the subscription. Subscribe again in Plan and billing to keep using it.",
    );
  });

  it("⭐ trial vencido sem pagamento lê 'teste grátis' + 'assine'; pagamento atrasado lê 'pagamento' + 'pague' (#2753)", () => {
    const doTrial = textoDoAviso("suspende_em_breve", { ...base, origem: "teste" }).corpo;
    const doAtraso = textoDoAviso("suspende_em_breve", { ...base, origem: "atraso" }).corpo;
    expect(doTrial).toContain("free trial");
    expect(doTrial).toContain("Subscribe in Plan and billing before the suspension date to keep the account active.");
    expect(doTrial).not.toContain("Pay through the link to avoid it.");
    expect(doAtraso).toContain("Pay through the link to avoid it.");
    expect(doAtraso).not.toContain("free trial");

    // Na suspensão a diferença é ainda maior: não há pagamento pendente para
    // esperar, então a conta volta a funcionar quando ele ASSINA.
    expect(textoDoAviso("suspensa", { ...base, origem: "teste" }).corpo).toContain("Subscribe in Plan and billing to reactivate");
    expect(textoDoAviso("suspensa", { ...base, origem: "atraso" }).corpo).toContain("as soon as the payment is confirmed");
  });

});
