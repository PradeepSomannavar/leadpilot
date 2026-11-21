import { describe, expect, it } from "vitest";

import { vetoReason } from "@/lib/leads/veto-activity";

describe("vetoReason — a frase da linha 'Não enviei'", () => {
  it("trava comercial com trecho cita o trecho", () => {
    expect(vetoReason("commercial_restriction", "commercial_requires_human", "sem custo")).toBe(
      "I didn't send it: the message touched on amounts or negotiation, which are only handled by the team (the text had \"sem custo\")",
    );
  });

  it("trava comercial sem trecho não inventa parênteses", () => {
    expect(vetoReason("commercial_restriction", "commercial_requires_human", null)).toBe(
      "I didn't send it: the message touched on amounts or negotiation, which are only handled by the team",
    );
    expect(vetoReason("commercial_restriction", "commercial_requires_human")).toBe(
      "I didn't send it: the message touched on amounts or negotiation, which are only handled by the team",
    );
  });

  it("conversa com a equipe não é pedido para parar", () => {
    expect(vetoReason("stop", "atendimento_com_humano")).toBe("I didn't send it: the conversation is with the team");
  });

  it("teto de respostas explica em português e diz que a equipe foi avisada (#4590)", () => {
    expect(vetoReason("teto_de_respostas", "teto_de_respostas")).toBe(
      "I didn't send it: this conversation has already received many automatic replies in a short time — there may be a bot on the other side; the team was notified in the Hub",
    );
  });

  it("os outros motivos seguem como eram", () => {
    expect(vetoReason("stop", "opted_out")).toBe("Didn't send: the contact asked to stop receiving messages");
    expect(vetoReason("gate_novo", "cod_x")).toBe('I didn\'t send it: blocked by the rule "gate_novo" (cod_x)');
  });
});
