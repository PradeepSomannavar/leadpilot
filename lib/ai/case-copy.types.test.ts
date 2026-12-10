import { describe, expect, it } from "vitest";

import { openHumanCaseInputSchema } from "@/lib/agent-engine/agent/human-cases";

import { CASE_TYPES, AI_CASE_TYPES, caseTypeLabel } from "./case-copy";

describe("case subject vocabulary", () => {
  it("every type has a screen label AND AI guidance", () => {
    for (const k of Object.keys(CASE_TYPES)) {
      expect(CASE_TYPES[k as keyof typeof CASE_TYPES], k).toBeTruthy();
      expect(AI_CASE_TYPES[k as keyof typeof CASE_TYPES], k).toBeTruthy();
    }

    expect(Object.keys(AI_CASE_TYPES).sort()).toEqual(Object.keys(CASE_TYPES).sort());
  });

  it("the tool accepts exactly the source types, no more or less", () => {
    for (const k of Object.keys(CASE_TYPES)) {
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


    expect(caseTypeLabel("tipo_que_nao_existe")).toBe(CASE_TYPES.outro);
    expect(caseTypeLabel("")).toBe(CASE_TYPES.outro);
    expect(caseTypeLabel("agendamento")).toBe(CASE_TYPES.agendamento);
  });

  it("the list stays short: many categories produce inconsistent classification", () => {
    expect(Object.keys(CASE_TYPES).length).toBeLessThanOrEqual(8);
  });
});
