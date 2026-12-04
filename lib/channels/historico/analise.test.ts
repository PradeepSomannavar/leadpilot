import { describe, expect, it } from "vitest";

import {
  montarTranscricaoDoHistorico,
  parseResultadoDaAnaliseDoHistorico,
  qualificationPreenchida,
} from "./analise";

const ID_1 = "11111111-1111-4111-8111-111111111111";
const ID_2 = "22222222-2222-4222-8222-222222222222";

describe("History analysis", () => {
  it("Builds the transcript in order and retains the newest excerpt when truncating", () => {
    const tape = montarTranscricaoDoHistorico(
      [
        { id: ID_1, direction: "inbound", sent_at: "2026-01-01", body: "quero 500 cadeiras" },
        { id: ID_2, direction: "outbound", sent_at: "2026-01-02", body: "vou enviar a proposta" },
      ],
      100,
    );
    expect(tape.truncada).toBe(true);
    expect(tape.texto).toContain(ID_2);
    expect(tape.texto).not.toContain(ID_1);
  });

  it("Rejects model-invented evidence", () => {
    const response = JSON.stringify({
      commitments: [],
      objections: [],
      next_action: null,
      rolling_summary: "Cliente pediu cotação.",
      qualification: { budget: null, authority: null, need: "cadeiras", timeline: null },
      evidence_message_ids: [ID_2],
    });
    expect(() => parseResultadoDaAnaliseDoHistorico(response, new Set([ID_1]))).toThrow(
      "analise_historico_evidencia_inventada",
    );
  });

  it("Removes nulls before updating existing BANT", () => {
    expect(
      qualificationPreenchida({ budget: null, authority: "decisor", need: "500 cadeiras", timeline: null }),
    ).toEqual({ authority: "decisor", need: "500 cadeiras" });
  });
});
