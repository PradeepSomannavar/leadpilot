import { describe, expect, it } from "vitest";

import { caseEventLabel } from "./case-copy";

describe("caseEventLabel — quem respondeu", () => {
  it("resposta do cliente fora do atendimento atual fica marcada; o resto segue igual", () => {
    const lead = { kind: "lead_provided", actor_kind: "lead", human_action: null } as const;
    expect(caseEventLabel({ ...lead, fora_da_fronteira: "true" })).toBe(
      "The customer replied outside the current service (no WhatsApp notice)",
    );
    expect(caseEventLabel({ ...lead, fora_da_fronteira: "false" })).toBe("The customer responded");
    expect(caseEventLabel({ ...lead, fora_da_fronteira: null })).toBe("The customer responded");
  });

  it("resposta pelo WhatsApp de avisos não é atribuída a quem olha a tela", () => {
    for (const human_action of ["resolved", "need_lead_info"] as const) {
      expect(
        caseEventLabel({ kind: "human_replied", actor_kind: "human", human_action, source: "whatsapp" }),
      ).toBe("The team replied via WhatsApp");
    }
  });

  it("resposta pela tela continua na segunda pessoa", () => {
    expect(
      caseEventLabel({ kind: "human_replied", actor_kind: "human", human_action: "resolved", source: null }),
    ).toBe("You completed the case");
    expect(caseEventLabel({ kind: "human_replied", actor_kind: "human", human_action: "resolved" })).toBe(
      "You completed the case",
    );
  });
});
