import { describe, expect, it } from "vitest";

import { openHumanCaseInputSchema } from "@/lib/agent-engine/agent/human-cases";

import { TIPOS_DE_CASO, TIPOS_DE_CASO_PARA_A_IA, tipoDeCasoLabel } from "./case-copy";

describe("case subject vocabulary", () => {
  it("every type has a screen label AND AI guidance", () => {
    for (const k of Object.keys(TIPOS_DE_CASO)) {
      expect(TIPOS_DE_CASO[k as keyof typeof TIPOS_DE_CASO], k).toBeTruthy();
      expect(TIPOS_DE_CASO_PARA_A_IA[k as keyof typeof TIPOS_DE_CASO], k).toBeTruthy();
    }

    expect(Object.keys(TIPOS_DE_CASO_PARA_A_IA).sort()).toEqual(Object.keys(TIPOS_DE_CASO).sort());
  });

  it("the tool accepts exactly the source types, no more or less", () => {
    for (const k of Object.keys(TIPOS_DE_CASO)) {
      const r = openHumanCaseInputSchema.safeParse({
        title: "t",
        summary: "s",
        blocker: "b",
        kind: k,
      });
      expect(r.success, `a tool recusou "${k}", que está no vocabulário`).toBe(true);
    }
  });

  it("a model-invented type is rejected", () => {


    const r = openHumanCaseInputSchema.safeParse({
      title: "t",
      summary: "s",
      blocker: "b",
      kind: "reclamacao_de_unha",
    });
    expect(r.success).toBe(false);
  });

  it("type is OPTIONAL: classification must never prevent request delivery", () => {
    const r = openHumanCaseInputSchema.safeParse({ title: "t", summary: "s", blocker: "b" });
    expect(r.success).toBe(true);
  });

  it("an unknown database value uses the generic label without breaking the screen", () => {


    expect(tipoDeCasoLabel("tipo_que_nao_existe")).toBe(TIPOS_DE_CASO.outro);
    expect(tipoDeCasoLabel("")).toBe(TIPOS_DE_CASO.outro);
    expect(tipoDeCasoLabel("agendamento")).toBe(TIPOS_DE_CASO.agendamento);
  });

  it("the list stays short: many categories produce inconsistent classification", () => {
    expect(Object.keys(TIPOS_DE_CASO).length).toBeLessThanOrEqual(8);
  });
});
