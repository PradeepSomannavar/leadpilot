import { describe, it, expect } from "vitest";

import { diffCheckpoint, type CheckpointContent } from "./checkpoint-diff";

const empty = (over: Partial<CheckpointContent> = {}): CheckpointContent => ({
  commitments: [],
  objections: [],
  next_action: null,
  rolling_summary: null,
  ...over,
});

describe("what ENTERS the timeline", () => {
  it("new objection", () => {
    const r = diffCheckpoint(empty(), empty({ objections: ["preço acima do orçamento"] }));
    expect(r.emit).toBe(true);
    expect(r.addedObjections).toEqual(["preço acima do orçamento"]);
    expect(r.reason).toBe("New objection: preço acima do orçamento");
  });

  it("new commitment", () => {
    const r = diffCheckpoint(empty(), empty({ commitments: ["retorna terça"] }));
    expect(r.emit).toBe(true);
    expect(r.reason).toBe("New appointment: retorna terça");
  });

  it("next action changed", () => {
    const r = diffCheckpoint(
      empty({ next_action: "aguardar resposta" }),
      empty({ next_action: "enviar proposta" }),
    );
    expect(r.emit).toBe(true);
    expect(r.nextActionChanged).toBe(true);
    expect(r.reason).toBe("Next action: enviar proposta");
  });

  it("multiple new facts enter one row, not three", () => {
    const r = diffCheckpoint(
      empty(),
      empty({
        objections: ["prazo longo"],
        commitments: ["envia documento"],
        next_action: "ligar amanhã",
      }),
    );
    expect(r.reason).toBe(
      "New objection: prazo longo · New appointment: envia documento · Next action: ligar amanhã",
    );
  });
});

describe("what STAYS OUT (section 2.4)", () => {
  it("rewritten summary only: AI summarizing again is not a new fact", () => {
    const r = diffCheckpoint(
      empty({ objections: ["price"], rolling_summary: "cliente avaliando" }),
      empty({ objections: ["price"], rolling_summary: "cliente segue avaliando, citou concorrente" }),
    );
    expect(r.emit).toBe(false);
    expect(r.reason).toContain("only rewrote the summary — doesn't change what to do next");
  });

  it("repeated SAME objection from previous turn stays out", () => {
    const r = diffCheckpoint(
      empty({ objections: ["preço acima do orçamento"] }),
      empty({ objections: ["preço acima do orçamento"] }),
    );
    expect(r.emit).toBe(false);
  });

  it("same objection with different whitespace/case remains the same", () => {
    const r = diffCheckpoint(
      empty({ objections: ["Preço acima do orçamento"] }),
      empty({ objections: ["  preço   ACIMA do orçamento "] }),
    );
    expect(r.emit).toBe(false);
  });

  it("repeated same next action stays out", () => {
    const r = diffCheckpoint(
      empty({ next_action: "enviar proposta" }),
      empty({ next_action: "enviar proposta" }),
    );
    expect(r.emit).toBe(false);
  });

  it("cleared next action creates no activity: disappearance is not decision", () => {
    const r = diffCheckpoint(empty({ next_action: "enviar proposta" }), empty({ next_action: null }));
    expect(r.emit).toBe(false);
  });

  it("entirely empty checkpoint (turn finding nothing) stays out", () => {
    expect(diffCheckpoint(null, empty()).emit).toBe(false);
    expect(diffCheckpoint(empty(), empty()).emit).toBe(false);
  });

  it("duplicate item WITHIN checkpoint counts once", () => {
    const r = diffCheckpoint(empty(), empty({ objections: ["price", "Price", "Price"] }));
    expect(r.addedObjections).toEqual(["price"]);
  });

  it("empty string is not an objection", () => {
    const r = diffCheckpoint(empty(), empty({ objections: ["", "   "] }));
    expect(r.emit).toBe(false);
  });
});

describe("first checkpoint", () => {
  it("with new fact, enters timeline", () => {
    expect(diffCheckpoint(null, empty({ objections: ["quer desconto"] })).emit).toBe(true);
  });

  it("without new fact, stays out: AI starting to think is not an event", () => {
    const r = diffCheckpoint(null, empty({ rolling_summary: "primeira conversa" }));
    expect(r.emit).toBe(false);
    expect(r.reason).toContain("first checkpoint without a commitment, objection, or next action");
  });
});

describe("volume curation (12/day cap for machine actors only)", () => {
  it("40 summary-only turns produce ZERO activities", () => {
    let previous: CheckpointContent = empty({ objections: ["price"], next_action: "aguardar" });
    let emitted = 0;
    for (let i = 0; i < 40; i++) {
      const current = empty({
        objections: ["price"],
        next_action: "aguardar",
        rolling_summary: `resumo versão ${i}`,
      });
      if (diffCheckpoint(previous, current).emit) emitted++;
      previous = current;
    }
    expect(emitted).toBe(0);
  });

  it("real 40-turn conversation with 3 new facts produces 3 rows", () => {
    const facts = [3, 17, 29];
    let previous: CheckpointContent = empty();
    let emitted = 0;
    for (let i = 0; i < 40; i++) {
      const current: CheckpointContent = facts.includes(i)
        ? empty({
            objections: [...previous.objections, `objeção ${i}`],
            rolling_summary: `resumo ${i}`,
          })
        : empty({ objections: previous.objections, rolling_summary: `resumo ${i}` });
      if (diffCheckpoint(previous, current).emit) emitted++;
      previous = current;
    }
    expect(emitted).toBe(3);
  });
});
