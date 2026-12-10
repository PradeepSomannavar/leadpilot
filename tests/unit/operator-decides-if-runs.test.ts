import { describe, expect, it } from "vitest";

import { decideWhetherToRun } from "@/lib/agent-engine/agent/operator-turn";
import type { TurnDeclaration } from "@/lib/agent-engine/agent/declaration";

const WITH_PROMISE: TurnDeclaration = {
  intencoes: [],
  promessas: [{ o_que: "confirmo o horário até amanhã", prazo: null }],
  nada_a_declarar: false,
};

const EMPTY: TurnDeclaration = { intencoes: [], promessas: [], nada_a_declarar: true };

describe("the Operator decides whether to run", () => {
  it("paper off: does not rotate, and the reason is recorded", () => {
    const d = decideWhetherToRun({ papelLigado: false, declaracao: WITH_PROMISE });
    expect(d.roda).toBe(false);
    expect(d.roda === false && d.desfecho.porque).toBe("papel_desligado");
  });

  it("disconnected wins all — not even an open promise makes a disconnected paper run", () => {


    expect(decideWhetherToRun({ papelLigado: false, declaracao: null }).roda).toBe(false);
  });

  it("declared that there was nothing: it DOES NOT run — whoever evaluated it was there, with all the context", () => {
    const d = decideWhetherToRun({ papelLigado: true, declaracao: EMPTY });
    expect(d.roda).toBe(false);
    expect(d.roda === false && d.desfecho.tipo).toBe("nada_a_fazer");
  });

  it("NOT declared (absent): RODA — no one evaluated it, and that's where it matters most", () => {
    expect(decideWhetherToRun({ papelLigado: true, declaracao: null }).roda).toBe(true);
  });

  it("the two states lead to OPPOSITE decisions — it is the assertion that the distinction exists to support", () => {
    const ausente = decideWhetherToRun({ papelLigado: true, declaracao: null });
    const empty = decideWhetherToRun({ papelLigado: true, declaracao: EMPTY });
    expect(ausente.roda).not.toBe(empty.roda);
  });

  it("declaration with content: wheel", () => {
    expect(decideWhetherToRun({ papelLigado: true, declaracao: WITH_PROMISE }).roda).toBe(true);
  });

  it("nothing_to_declarar:false with empty lists still RUN — the model did not assert that there was nothing", () => {
    const withoutAssert: TurnDeclaration = { intencoes: [], promessas: [], nada_a_declarar: false };
    expect(decideWhetherToRun({ papelLigado: true, declaracao: withoutAssert }).roda).toBe(true);
  });
});
