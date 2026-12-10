import { describe, expect, it } from "vitest";
import { containsCommercialSubjectInOutput, containsRestrictedCommercialSubject, commercialRequiresHuman, blocksDueToCommercialRestriction } from "./commercial-subject";

describe("human-only pricing and negotiation", () => {
  it.each(["Quanto custa?", "Qual o preço dos óculos?", "Tem desconto?", "Pode parcelar?",
    "Passa o Pix", "Quero um orçamento", "Está grátis?", "A promoção vale?", "R$ 199,90",
    "Tenho boleto", "Quero pagar", "Preciso de reembolso",
    "Está caro", "Aceptan pago con tarjeta?", "Qual o valor?", "Condição de crédito", "Fica 299", "A partir de 199", "299,90",
    "Quanto custa o óculos?", "Fica R$ 250,00 em 3x", "Dá para fazer em 10x?", "São 10x de 29,90",
    "Quanto vocês cobram?", "Qual o valor da consulta?", "Tem 10% off?"])
    ("withholds commercial terms: %s", s => expect(containsRestrictedCommercialSubject(s)).toBe(true));
  it.each(["Rua das Flores, 2054", "Avenida dos Exemplos, 1317", "Sala 01",
    "(11) 4000-0000", "Abre às 8:30?", "Quero o Maps", "Falar com a unidade A", "Bom dia",
    "Tem armações?", "Segunda a sexta", "Gostei do atendimento",
    "dia 15.10 às 14.30", "Abrimos às 9.00", "Tome 1 comprimido 2x ao dia", "Estou com 40% de visão",
    "O plano cobre isso?", "Me fala o valor nutricional", "15/10 às 14:30"])
    ("distinguishes routine/address from price: %s", s => expect(containsRestrictedCommercialSubject(s)).toBe(false));
  it("read failures never grant permission", async () => {
    await expect(commercialRequiresHuman({ query: async () => { throw Error("offline"); } }, "org"))
      .rejects.toThrow("offline");
  });
  it.each([true, false, "true", undefined])("only boolean true enables: %s", async enabled => {
    expect(await commercialRequiresHuman({ query: async () => ({ rows: [{ enabled }] }) }, "org"))
      .toBe(enabled === true);
  });
  it("reads organization layer from org_guardrail_layers, not distribution", async () => {
    const calls: Array<{ sql: string; values: unknown[] }> = [];
    await commercialRequiresHuman({ query: async (sql, values) => { calls.push({ sql, values }); return { rows: [] }; } }, "org");
    expect(calls[0]?.sql).toMatch(/from org_guardrail_layers/);
    expect(calls[0]?.values).toEqual(["org", "restricao_comercial"]);
  });


  const ONLY_IN_OUTPUT = ["O total é 299.90 BRL", "EUR 40", "Total: 299.90 USD", "O valor é 300",
    "Por 299.90 você leva", "Leva por 299.90", "299.90 cada", "cem euros", "R$",
    "Hay descuento", "En 3 cuotas", "Cuesta 40", "The price is 30", "It costs 40", "We have a discount"];
  it.each(ONLY_IN_OUTPUT)("output blocks what input permits: %s", s => {
    expect(containsRestrictedCommercialSubject(s)).toBe(false);
    expect(containsCommercialSubjectInOutput(s)).toBe(true);
  });
  it.each(["trezentos reais", "Fica R$ 250,00 em 3x", "Pagamento à vista", "Pode pagar no boleto ou pix",
    "Qual o preço?", "Tem desconto?", "Em 3 parcelas"])
    ("output catches everything input catches: %s", s => expect(containsCommercialSubjectInOutput(s)).toBe(true));

  it.each(["Rua das Flores, 2054", "Sala 01", "(11) 4000-0000", "Abre às 8:30?", "dia 15.10 às 14.30",
    "Abrimos às 9.00", "Tome 1 comprimido 2x ao dia", "Estou com 40% de visão", "15/10 às 14:30",
    "Seu horário ficou para 14.30, combinado?", "Temos 3 unidades"])
    ("output distinguishes routine from price: %s", s => expect(containsCommercialSubjectInOutput(s)).toBe(false));
});


describe("amounts without currency or decimal separators", () => {
  const PASSED = ["O investimento é de 2.500", "Consigo fazer por 1.800 se fechar hoje",
    "Consigo fazer por 1800 se fechar hoje", "Te faço 1800 se fechar hoje", "10 vezes sem juros",
    "Em 12 vezes no cartão", "A mensalidade é 199", "Son 500 pesos"];
  it.each(PASSED)("output blocks: %s", s => expect(containsCommercialSubjectInOutput(s)).toBe(true));
  it.each(["Qual o investimento?", "Qual a mensalidade?", "Dá pra fazer em 10 vezes?", "Tem anuidade?"])
    ("input redirects before routing: %s", s => expect(containsRestrictedCommercialSubject(s)).toBe(true));
  it.each(["Os honorários ficam com o escritório", "Tem cupom?", "Dá um abatimento?", "São 10 vezes de 29"])
    ("output-only price terms: %s", s => expect(containsCommercialSubjectInOutput(s)).toBe(true));

  it.each(["Nossa taxa de sucesso é de 90%", "dia 15.10 às 14.30", "Seu retorno é 15 de outubro de 2026",
    "Já atendemos mais de 1.000 clientes", "Tome 2 vezes ao dia", "Venha 3 vezes por semana",
    "Treino com pesos livres", "Ligue (11) 4000-0000", "Atendemos de 14.30 às 18.00"])
    ("output permits: %s", s => expect(containsCommercialSubjectInOutput(s)).toBe(false));
  it.each(["Tome 2 vezes ao dia", "Já vim aqui 3 vezes", "Nossa taxa de sucesso é de 90%"])
    ("input does not redirect: %s", s => expect(containsRestrictedCommercialSubject(s)).toBe(false));
});


describe("output installments require payment context", () => {
  it.each(["3x 600", "12x de 150", "12x150", "São 10 vezes de 29", "10 vezes sem juros",
    "Em 12 vezes no cartão", "Dá em até 6 vezes"])
    ("output blocks: %s", s => expect(containsCommercialSubjectInOutput(s)).toBe(true));
  it.each(["Você já remarcou 3 vezes", "Ligamos 2 vezes e ninguém atendeu", "Use 2 vezes diariamente",
    "Rua Augusta, 1500", "CEP 01310-100", "Traga uma foto 3x4", "Faça 3x12 repetições", "Tome 2x ao dia"])
    ("output permits: %s", s => expect(containsCommercialSubjectInOutput(s)).toBe(false));
});


describe("output installments: amount after whitespace without 'de'", () => {
  it.each(["10 vezes 99", "12x 50", "3 vezes 200", "6x R$ 80", "São 10 vezes 99 no total", "Dá 12x 50 pra você"])
    ("output blocks: %s", s => expect(containsCommercialSubjectInOutput(s)).toBe(true));
  it.each(["Você já remarcou 3 vezes", "Ligamos 2 vezes e ninguém atendeu", "Use 2 vezes diariamente",
    "Tome 2x ao dia", "A sala 3x4 está livre", "Rua Augusta, 1500", "CEP 01310-100", "Caminhe 2x 30 minutos",
    "Faça 3 vezes 10 repetições", "Pingue 2 vezes 10 gotas", "Venha 2x 14:30", "Recorte 2x 80 cm",
    "Tome 3 vezes 1 comprimido", "Repita 2x 15 dias"])
    ("output permits: %s", s => expect(containsCommercialSubjectInOutput(s)).toBe(false));
});

describe("restricaoComercialBarra: both sending paths share the rule", () => {
  const notify = () => {};
  it("bodies without prices skip preference reads", async () => {
    let read = false;
    expect(await blocksDueToCommercialRestriction("Bom dia", async () => (read = true), notify)).toBe(false);
    expect(read).toBe(false);
  });
  it.each([true, false])("priced bodies follow preference: %s", async enabledLocal => {
    expect(await blocksDueToCommercialRestriction("por 1.800", async () => enabledLocal, notify)).toBe(enabledLocal);
  });
  it("timed-out reads count as enabled", async () => {
    expect(await blocksDueToCommercialRestriction("por 1.800", async () => { throw Error("offline"); }, notify)).toBe(true);
  });
});
