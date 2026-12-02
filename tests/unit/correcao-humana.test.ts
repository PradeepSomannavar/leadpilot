import { describe, expect, it } from "vitest";

import {
  ehCorrecaoDeMovimentoDaIa,
  ondeAIaMaisErra,
  type MovimentoRegistrado,
} from "@/lib/leads/correcao-humana";

const STAGE = "aaaaaaaa-0000-4000-8000-00000000000a";
const STAGE_B = "bbbbbbbb-0000-4000-8000-00000000000b";
const STAGE_C = "cccccccc-0000-4000-8000-00000000000c";
const AGENT = "a9e07e00-0000-4000-8000-000000000001";

function movement(
  actorKind: string,
  from: string | null,
  to: string,
  agentId: string | null = null,
): MovimentoRegistrado {
  return { actorKind, fromStageId: from, toStageId: to, performedAt: "2026-08-07T10:00:00Z", agentId };
}

describe("what COUNTS as correction", () => {
  it("human returns the card to where the AI took it from — the strongest signal", () => {
    const v = ehCorrecaoDeMovimentoDaIa({
      anteriores: [movement("ai", STAGE, STAGE_B, AGENT)],
      deEtapa: STAGE_B,
      paraEtapa: STAGE,
    });
    expect(v.ehCorrecao).toBe(true);
    if (!v.ehCorrecao) return;
    expect(v.tipo).toBe("devolucao");


    expect(v.etapaDaIa).toBe(STAGE_B);
    expect(v.agentId).toBe(AGENT);
  });

  it("human sends it to ANOTHER step is also a correction — ignoring it would lose half the signal", () => {

    const v = ehCorrecaoDeMovimentoDaIa({
      anteriores: [movement("ai", STAGE, STAGE_B, AGENT)],
      deEtapa: STAGE_B,
      paraEtapa: STAGE_C,
    });
    expect(v.ehCorrecao).toBe(true);
    if (!v.ehCorrecao) return;
    expect(v.tipo).toBe("redirecionamento");
    expect(v.etapaDaIa).toBe(STAGE_B);
  });
});

describe("what DOESN’T count — and each case avoids a false signal", () => {
  it("last move was from ANOTHER HUMAN: it's normal team work", () => {


    const v = ehCorrecaoDeMovimentoDaIa({
      anteriores: [movement("user", STAGE_B, STAGE_C), movement("ai", STAGE, STAGE_B, AGENT)],
      deEtapa: STAGE_C,
      paraEtapa: STAGE,
    });
    expect(v.ehCorrecao).toBe(false);
    if (v.ehCorrecao) return;
    expect(v.motivo).toBe("anterior_nao_foi_a_ia");
  });

  it("movement of the SYSTEM before does not count — the birth of the card is not the decision of the AI", () => {
    const v = ehCorrecaoDeMovimentoDaIa({
      anteriores: [movement("system", null, STAGE)],
      deEtapa: STAGE,
      paraEtapa: STAGE_B,
    });
    expect(v.ehCorrecao).toBe(false);
  });

  it("card without history: first move doesn't fix anything", () => {
    const v = ehCorrecaoDeMovimentoDaIa({ anteriores: [], deEtapa: STAGE, paraEtapa: STAGE_B });
    expect(v.ehCorrecao).toBe(false);
    if (v.ehCorrecao) return;
    expect(v.motivo).toBe("sem_movimento_anterior");
  });

  it("moving to the SAME step is not a fix", () => {
    const v = ehCorrecaoDeMovimentoDaIa({
      anteriores: [movement("ai", STAGE, STAGE_B, AGENT)],
      deEtapa: STAGE_B,
      paraEtapa: STAGE_B,
    });
    expect(v.ehCorrecao).toBe(false);
    if (v.ehCorrecao) return;
    expect(v.motivo).toBe("mesmo_destino");
  });

  it("only the LAST move matters, not any AI move in history", () => {


    const v = ehCorrecaoDeMovimentoDaIa({
      anteriores: [
        movement("user", STAGE, STAGE_C),
        movement("ai", STAGE_B, STAGE, AGENT),
        movement("ai", STAGE, STAGE_B, AGENT),
      ],
      deEtapa: STAGE_C,
      paraEtapa: STAGE_B,
    });
    expect(v.ehCorrecao).toBe(false);
  });
});

describe("the aggregate — the signal only becomes a decision when someone can READ", () => {
  const name = (id: string) => (id === STAGE_B ? "Qualificando" : id === STAGE_C ? "Negociando" : "New");
  const correction = (stage: string, type: "devolucao" | "redirecionamento") => ({
    etapaDaIa: stage,
    etapaDaIaNome: name(stage),
    tipo: type,
  });

  it("groups by stage and orders by the most corrected", () => {


    const r = ondeAIaMaisErra([
      correction(STAGE_B, "devolucao"),
      correction(STAGE_B, "devolucao"),
      correction(STAGE_C, "redirecionamento"),
      correction(STAGE_B, "redirecionamento"),
    ]);
    expect(r[0]!.nome).toBe("Qualificando");
    expect(r[0]!.correcoes).toBe(3);
    expect(r[0]!.devolucoes).toBe(2);
    expect(r[0]!.redirecionamentos).toBe(1);
    expect(r[1]!.nome).toBe("Negociando");
  });

  it("tie breaks by name — stable order on a screen that compares between days", () => {
    const r = ondeAIaMaisErra([correction(STAGE_C, "devolucao"), correction(STAGE_B, "devolucao")]);
    expect(r.map((x) => x.nome)).toEqual(["Negociando", "Qualificando"]);
  });

  it("no corrections, empty list — non-zero disguised as data", () => {
    expect(ondeAIaMaisErra([])).toEqual([]);
  });
});
