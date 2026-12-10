import { describe, expect, it, vi } from "vitest";

import { readConversationValue, excerptSupportsValue } from "./conversation-value";

const ORG = "11111111-1111-1111-1111-111111111111";
const CONTACT = "33333333-3333-3333-3333-333333333333";

function adminWith(messages: Array<{ direction: string; body: string | null; media_derived_text?: string | null }>) {
  const filters: Array<[string, unknown]> = [];
  const constructor = {
    select: () => constructor,
    eq: (column: string, value: unknown) => {
      filters.push([column, value]);
      return constructor;
    },
    in: () => constructor,
    order: () => constructor,
    limit: async () => ({
      data: messages.map((m) => ({ media_derived_text: null, ...m })),
      error: null,
    }),
  };
  return { admin: { from: () => constructor } as never, filtros: filters };
}

const CONVERSATION = [
  { direction: "inbound", body: "fechado, 497 no pix" },
  { direction: "outbound", body: "A Mentoria Speed sai por R$ 497,00 à vista" },
  { direction: "inbound", body: "quanto custa a mentoria?" },
];

describe("trechoSustentaOValor — guard against invented amounts", () => {
  const transcription = "Cliente: quanto custa?\nAtendente: A Mentoria sai por R$ 1.497,00 à vista";

  it("Accepts an existing conversation excerpt carrying the amount", () => {
    expect(excerptSupportsValue("A Mentoria sai por R$ 1.497,00", transcription, 1497)).toBe(true);
  });

  it("Rejects nonexistent conversation excerpts as hallucinations", () => {
    expect(excerptSupportsValue("ficou R$ 1.497,00 no total", transcription, 1497)).toBe(false);
  });

  it("Rejects tenfold amounts even when all digits occur: 1.497,00 is never 14970", () => {
    expect(excerptSupportsValue("A Mentoria sai por R$ 1.497,00", transcription, 14970)).toBe(false);
    expect(excerptSupportsValue("A Mentoria sai por R$ 1.497,00", transcription, 149.7)).toBe(false);
  });

  it.each([
    ["fechado em 497 no pix", 497],
    ["fica R$ 497,90", 497.9],
    ["total USD 1,497.00", 1497],
    ["deu 1.497 certinho", 1497],
    ["R$2.350,5 no cartão", 2350.5],
  ])("Reads amount %j as %d", (excerpt, valueLocal) => {
    expect(excerptSupportsValue(excerpt, `Cliente: ${excerpt}`, valueLocal)).toBe(true);
  });
});

describe("Read conversation value", () => {
  it("Returns amount, currency, product and excerpt when the amount is stated", async () => {
    const { admin, filtros: filtersLocal } = adminWith(CONVERSATION);
    const callTemplate = vi.fn().mockResolvedValue({
      houve_valor: true,
      valor: 497,
      moeda: "brl",
      produto: "Mentoria Speed",
      trecho: "fechado, 497 no pix",
    });

    const r = await readConversationValue(admin, ORG, CONTACT, "BRL", { chamarModelo: callTemplate });

    expect(r).toEqual({
      ok: true,
      valorCentavos: 497_00,
      moeda: "BRL",
      produto: "Mentoria Speed",
      trecho: "fechado, 497 no pix",
    });
    // Organização no filtro: o client é service-role.
    expect(filtersLocal).toContainEqual(["organization_id", ORG]);
    const transcriptionLocal = callTemplate.mock.calls[0]![0] as string;
    expect(transcriptionLocal.indexOf("quanto custa")).toBeLessThan(transcriptionLocal.indexOf("fechado"));
  });

  it("Rejects an amount absent from the conversation even if the model claims otherwise", async () => {
    const { admin } = adminWith(CONVERSATION);
    const callTemplateLocal = vi.fn().mockResolvedValue({
      houve_valor: true,
      valor: 4970,
      moeda: "BRL",
      produto: null,
      trecho: "fechado, 4970 no pix",
    });

    const r = await readConversationValue(admin, ORG, CONTACT, "BRL", { chamarModelo: callTemplateLocal });

    expect(r.ok).toBe(false);
  });

  it("A model without an amount returns ok:false with a readable reason", async () => {
    const { admin } = adminWith(CONVERSATION);
    const callTemplateLocal2 = vi.fn().mockResolvedValue({
      houve_valor: false,
      valor: null,
      moeda: null,
      produto: null,
      trecho: null,
    });

    const r = await readConversationValue(admin, ORG, CONTACT, "BRL", { chamarModelo: callTemplateLocal2 });

    expect(r).toEqual({ ok: false, motivo: "The AI didn't find the sale amount stated in the conversation." });
  });

  it("AI budget/provider failure never throws and becomes a reason", async () => {
    const { admin } = adminWith(CONVERSATION);
    const callTemplateLocal3 = vi.fn().mockRejectedValue(new Error("orçamento mensal de IA atingido"));

    const r = await readConversationValue(admin, ORG, CONTACT, "BRL", { chamarModelo: callTemplateLocal3 });

    expect(r.ok).toBe(false);
    expect(r.ok === false && r.motivo).toContain("orçamento mensal de IA atingido");
  });

  it("A non-ISO-4217 currency falls back to deal currency", async () => {
    const { admin } = adminWith(CONVERSATION);
    const callTemplateLocal4 = vi.fn().mockResolvedValue({
      houve_valor: true,
      valor: 497,
      moeda: "reais",
      produto: null,
      trecho: "fechado, 497 no pix",
    });

    const r = await readConversationValue(admin, ORG, CONTACT, "BRL", { chamarModelo: callTemplateLocal4 });

    expect(r.ok && r.moeda).toBe("BRL");
  });

  it("Transcribed audio enters the conversation", async () => {
    const { admin } = adminWith([{ direction: "inbound", body: null, media_derived_text: "pode fechar os 300" }]);
    const callTemplateLocal5 = vi.fn().mockResolvedValue({
      houve_valor: true,
      valor: 300,
      moeda: "BRL",
      produto: null,
      trecho: "pode fechar os 300",
    });

    const r = await readConversationValue(admin, ORG, CONTACT, "BRL", { chamarModelo: callTemplateLocal5 });

    expect(r.ok && r.valorCentavos).toBe(300_00);
  });

  it("Without contact or text, does not call the model", async () => {
    const callTemplateLocal6 = vi.fn();
    expect((await readConversationValue(adminWith([]).admin, ORG, null, "BRL", { chamarModelo: callTemplateLocal6 })).ok).toBe(false);
    expect((await readConversationValue(adminWith([]).admin, ORG, CONTACT, "BRL", { chamarModelo: callTemplateLocal6 })).ok).toBe(false);
    expect(callTemplateLocal6).not.toHaveBeenCalled();
  });
});
