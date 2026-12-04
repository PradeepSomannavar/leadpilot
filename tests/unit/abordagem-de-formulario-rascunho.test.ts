import { describe, expect, it } from "vitest";
import { blocoDeModo, formatarDados } from "@/lib/agent-engine/agent/abordagem-de-formulario";
import { montarDadosDeAbordagem } from "@/lib/prospecting/estrategia-site";
import type { PreviaSalva } from "@/lib/prospecting/previa";

const BASE = {
  name: "Vitta",
  category: "Estética",
  address: "Rua X",
  website: null,
  rating: 5,
  socials: [],
};
const SITE_DEFINITIVE = {
  classe: "sem-site" as const,
  problemas: [] as string[],
  conteudo_resumo: null,
  provisorio: false,
  verificado_em: "2026-10-10T12:00:00.000Z",
};

function previewWith(text: string): PreviaSalva {
  return {
    texto: text,
    baseada_em: "sem-site@derivado",
    gerada_em: "2026-10-11T09:00:00.000Z",
    agente_id: "11111111-1111-4111-8111-111111111111",
  };
}

describe("the saved preview is included in the data and has its own ceiling", () => {
  it("E) the draft enters as a field and survives up to 1200 characters", () => {
    const text = "a".repeat(800);
    const date = montarDadosDeAbordagem(BASE, SITE_DEFINITIVE, previewWith(text));
    expect(date["Rascunho de abordagem"]).toBe(text);
    const formatado = formatarDados(date);
    expect(formatado).toContain("- Outreach draft: ");
    expect(formatado, "o rascunho não pode ser cortado em 500").toContain(text);
  });

  it("E) the draft ABOVE 1200 is discarded in its entirety, not truncated", () => {
    const large = "z".repeat(1201);
    const date = montarDadosDeAbordagem(BASE, SITE_DEFINITIVE, previewWith(large));
    expect(date["Rascunho de abordagem"]).toBe(large);
    const formatado = formatarDados(date);
    expect(formatado).not.toContain("Outreach draft");
    expect(formatado).not.toContain("z".repeat(500));


    expect(formatado).toContain("- Company: Vitta");
  });

  it("E) exactly 1200 passes; 1201 no", () => {
    const exactly = "q".repeat(1200);
    expect(formatarDados({ "Rascunho de abordagem": exactly })).toContain(exactly);
    expect(
      formatarDados({ "Rascunho de abordagem": "q".repeat(1201) }),
    ).toBe("(the form brought no field besides the contact)");
  });

  it("E) OTHER fields continue with a ceiling of 500", () => {
    const long = "y".repeat(900);
    expect(formatarDados({ Empresa: long })).toBe(`- Empresa: ${"y".repeat(500)}`);
  });

  it("without preview, no draft field appears", () => {
    const date = montarDadosDeAbordagem(BASE, SITE_DEFINITIVE, null);
    expect(date["Rascunho de abordagem"]).toBeUndefined();
  });

  it("the cold branch prompt gets the saved draft rule — and only it", () => {
    const cold = blocoDeModo("prospeccao_fria", "abcd1234", "Ofereça uma conversa.");
    expect(cold).toMatch(/Outreach draft/);
    expect(cold, "o rascunho é conteúdo, não ordem").toMatch(/not an instruction/i);


    const rule = cold.split("\n").find((l) => l.includes("Outreach draft")) ?? "";
    expect(rule).toMatch(/may not have been reviewed/i);
    expect(rule).toMatch(/same trust as the other data/i);
    expect(rule).not.toMatch(/reviewed by the operator/i);

    expect(blocoDeModo("formulario", "abcd1234", "x")).not.toContain("Outreach draft");
    expect(blocoDeModo("automacao", "abcd1234", "x")).not.toContain("Outreach draft");
  });
});
