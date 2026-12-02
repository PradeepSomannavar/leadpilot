import { describe, expect, it } from "vitest";

import {
  escolheSaida,
  podeAdiarOuPular,
  podePausar,
  podeRetomar,
  restanteDaEspera,
  retomadaApos,
  validaAdiamento,
} from "./intervencao";
import type { FlowEdge, FlowNode } from "./graph-schema";

const NOW = new Date("2026-08-10T12:00:00.000Z");

describe("eligibility for each intervention", () => {
  it("pauses running flows; resumes only PERSON-paused flows", () => {
    expect(podePausar("active")).toBe(true);
    expect(podePausar("waiting_reply")).toBe(true);
    expect(podePausar("completed")).toBe(false);


    expect(podePausar("paused_handoff")).toBe(false);

    expect(podeRetomar("paused_manual")).toBe(true);
    expect(podeRetomar("paused_handoff")).toBe(false);
    expect(podeRetomar("active")).toBe(false);

    expect(podeAdiarOuPular("active")).toBe(true);
    expect(podeAdiarOuPular("paused_manual")).toBe(false);
  });
});

describe("restanteDaEspera — clock freezes rather than resets", () => {
  it("preserves REMAINING wait for faithful resumption", () => {
    expect(restanteDaEspera("2026-08-10T16:00:00.000Z", NOW)).toBe(14_400_000);
  });

  it("expired waits resume immediately with zero remainder", () => {
    expect(restanteDaEspera("2026-08-10T11:00:00.000Z", NOW)).toBe(0);
    expect(restanteDaEspera(null, NOW)).toBe(0);
    expect(restanteDaEspera("data ilegível", NOW)).toBe(0);
  });
});

describe("retomadaApos", () => {
  it("returns prior state and remaining time", () => {
    const r = retomadaApos({ prior_status: "waiting_reply", restante_ms: 3_600_000 }, NOW);
    expect(r.status).toBe("waiting_reply");
    expect(r.next_eval_at).toBe("2026-08-10T13:00:00.000Z");
  });

  it("week-long pauses preserve remaining 4h instead of bursting", () => {
    const oneWeekAfter = new Date("2026-08-17T12:00:00.000Z");
    const r = retomadaApos({ prior_status: "active", restante_ms: 14_400_000 }, oneWeekAfter);
    expect(r.next_eval_at).toBe("2026-08-17T16:00:00.000Z");
  });

  it("lost pause events do NOT block immediate active resumption", () => {


    const r = retomadaApos(null, NOW);
    expect(r.status).toBe("active");
    expect(r.next_eval_at).toBe(NOW.toISOString());
  });

  it("tampered payloads never create invalid states", () => {
    const r = retomadaApos({ prior_status: "completed", restante_ms: -5 }, NOW);


    expect(r.status).toBe("active");
    expect(r.next_eval_at).toBe(NOW.toISOString());
  });
});

describe("escolheSaida — skipping never chooses for operators", () => {
  const edge = (id: string, target: string, priority = 0, condition: FlowEdge["condition"] = { type: "always" }): FlowEdge => ({
    id,
    source: "no-atual",
    target,
    priority,
    condition,
  });

  it("single outputs proceed without unnecessary selection", () => {
    const r = escolheSaida([edge("e1", "b")], "no-atual");
    expect(r.ok && r.edge.id).toBe("e1");
  });

  it("multiple outputs return UI options without choosing", () => {
    const r = escolheSaida(
      [edge("e1", "quente", 1, { type: "class_match", value: "quente" }), edge("e2", "frio", 0, { type: "class_match", value: "frio" })],
      "no-atual",
    );
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.codigo).toBe("escolha_necessaria");
      expect(r.opcoes.map((o) => o.edge_id)).toEqual(["e1", "e2"]);
      expect(r.opcoes[0]?.quando).toBe("when the AI classifies the reply as “quente”");
    }
  });

  it("options display stage names rather than comparison ids", () => {
    const ID_FROM_STAGE = "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b";
    const origin: FlowNode = {
      id: "no-atual",
      type: "condition",
      label: "Pagou?",
      position: { x: 0, y: 0 },
      config: {
        branching: "per_check",
        combinator: "and",
        checks: [{ id: "regra-1", field: "lead_stage", op: "eq", value: ID_FROM_STAGE }],
      },
    };
    const r = escolheSaida(
      [edge("e1", "a", 1, { type: "branch", branch_id: "regra-1" }), edge("e2", "b", 0)],
      "no-atual",
      null,
      origin,
      { etapa: (id) => (id === ID_FROM_STAGE ? "Pago · Vendas" : null) },
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.opcoes[0]?.quando).toBe("when the lead is in stage “Pago · Vendas”");
  });

  it("honors explicit selections", () => {
    const r = escolheSaida([edge("e1", "a"), edge("e2", "b")], "no-atual", "e2");
    expect(r.ok && r.edge.target).toBe("b");
  });

  it("rejects edges not leaving THIS step without silent replacement", () => {

    const other: FlowEdge = { id: "x", source: "outro-no", target: "z", priority: 0, condition: { type: "always" } };
    const r = escolheSaida([edge("e1", "a"), other], "no-atual", "x");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.codigo).toBe("caminho_invalido");
  });

  it("terminal steps have nowhere to skip", () => {
    const r = escolheSaida([], "no-atual");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.codigo).toBe("sem_caminho");
  });
});

describe("validaAdiamento", () => {
  it("accepts future times within 90 days", () => {
    expect(validaAdiamento("2026-08-12T12:00:00.000Z", NOW).ok).toBe(true);
  });

  it("rejects past, unreadable and over-horizon times", () => {
    const past = validaAdiamento("2026-08-09T12:00:00.000Z", NOW);
    expect(past.ok).toBe(false);
    if (!past.ok) expect(past.motivo).toBe("data_no_passado");

    const garbage = validaAdiamento("amanhã de manhã", NOW);
    expect(garbage.ok).toBe(false);
    if (!garbage.ok) expect(garbage.motivo).toBe("data_invalida");

    const far = validaAdiamento("2027-08-10T12:00:00.000Z", NOW);
    expect(far.ok).toBe(false);
    if (!far.ok) expect(far.motivo).toBe("data_longe_demais");
  });

  it("tolerates browser/server clock drift", () => {

    const almostNow = new Date(NOW.getTime() - 5_000).toISOString();
    expect(validaAdiamento(almostNow, NOW).ok).toBe(true);
  });
});
