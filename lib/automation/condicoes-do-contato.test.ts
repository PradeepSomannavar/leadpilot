import { describe, expect, it } from "vitest";

import { evaluateConditions } from "./conditions";

type Time = { starts_at: string; tipo: string | null };
type Facts = {
  agora: string;
  inscricao_viva: boolean | null;
  horarios: Time[] | null;
};


const NOW = "2026-11-02T12:00:00.000Z";

const facts = (partial: Partial<Facts> = {}): Facts => ({
  agora: NOW,
  inscricao_viva: false,
  horarios: [],
  ...partial,
});


const evaluate = (conditions: unknown, f: Facts, context: Record<string, unknown> = {}) =>
  evaluateConditions(conditions as never, context, f as never);

const FOLLOW_UP = "contato.followup_vivo";
const TIME = "contato.horario_marcado";

describe("'Contact has live follow-up' condition", () => {
  it("answers yes for live enrollment and no otherwise", () => {
    const yes = [{ field: FOLLOW_UP, op: "eq", value: "sim" }];



    expect(evaluate(yes, facts({ inscricao_viva: true }))).toBe(true);
    expect(evaluate(yes, facts({ inscricao_viva: false }))).toBe(false);
  });

  it("mirrored 'no' returns the opposite result — the fallback rule", () => {
    const not = [{ field: FOLLOW_UP, op: "eq", value: "nao" }];

    expect(evaluate(not, facts({ inscricao_viva: false }))).toBe(true);
    expect(evaluate(not, facts({ inscricao_viva: true }))).toBe(false);
  });

  it("an unmeasured fact after a failed read decides neither way", () => {
    const yes = [{ field: FOLLOW_UP, op: "eq", value: "sim" }];
    const not = [{ field: FOLLOW_UP, op: "eq", value: "nao" }];
    const notMeasured = facts({ inscricao_viva: null });


    expect(evaluate(yes, facts({ inscricao_viva: true }))).toBe(true);
    expect(evaluate(not, facts({ inscricao_viva: false }))).toBe(true);


    expect(evaluate(yes, notMeasured)).toBe(false);
    expect(evaluate(not, notMeasured)).toBe(false);
  });

  it("combines with event-field conditions using AND", () => {
    const rule = [
      { field: FOLLOW_UP, op: "eq", value: "nao" },
      { field: "lead.title", op: "eq", value: "Bia" },
    ];
    const context = { lead: { title: "Bia" } };

    expect(evaluate(rule, facts({ inscricao_viva: false }), context)).toBe(true);
    expect(evaluate(rule, facts({ inscricao_viva: true }), context)).toBe(false);
  });
});

describe("'Contact has an appointment' condition", () => {
  const time = (iso: string, type: string | null = "Consultation"): Time => ({
    starts_at: iso,
    tipo: type,
  });

  it("appointment within the next N days answers yes; outside the window, no", () => {
    const cond = [{ field: TIME, op: "eq", value: "sim|7" }];
    const inside = facts({ horarios: [time("2026-11-05T09:00:00.000Z")] });

    const outside = facts({ horarios: [time("2026-12-20T09:00:00.000Z")] });

    expect(evaluate(cond, inside)).toBe(true);
    expect(evaluate(cond, outside)).toBe(false);
  });

  it("without a window, any future appointment answers yes", () => {
    const cond = [{ field: TIME, op: "eq", value: "sim" }];

    expect(evaluate(cond, facts({ horarios: [time("2027-03-01T09:00:00.000Z")] }))).toBe(true);
    expect(evaluate(cond, facts({ horarios: [] }))).toBe(false);
  });

  it("a different requested type answers no; the same type spelled differently answers yes", () => {
    const cond = [{ field: TIME, op: "eq", value: "sim||Manutenção" }];



    expect(
      evaluate(cond, facts({ horarios: [time("2026-11-06T09:00:00.000Z", "manutencao")] })),
    ).toBe(true);
    expect(
      evaluate(cond, facts({ horarios: [time("2026-11-06T09:00:00.000Z", "Consultation")] })),
    ).toBe(false);
  });

  it("'no appointment in the next N days' is the fallback: yes only when none exists", () => {
    const cond = [{ field: TIME, op: "eq", value: "nao|7" }];

    expect(evaluate(cond, facts({ horarios: [] }))).toBe(true);
    expect(evaluate(cond, facts({ horarios: [time("2026-11-05T09:00:00.000Z")] }))).toBe(false);

    expect(evaluate(cond, facts({ horarios: [time("2026-12-20T09:00:00.000Z")] }))).toBe(true);
  });

  it("an unmeasured calendar after a failed read does not decide", () => {
    const yes = [{ field: TIME, op: "eq", value: "sim" }];
    const not = [{ field: TIME, op: "eq", value: "nao" }];
    const notMeasured = facts({ horarios: null });

    expect(evaluate(yes, facts({ horarios: [time("2026-11-05T09:00:00.000Z")] }))).toBe(true);
    expect(evaluate(yes, notMeasured)).toBe(false);
    expect(evaluate(not, notMeasured)).toBe(false);
  });
});
