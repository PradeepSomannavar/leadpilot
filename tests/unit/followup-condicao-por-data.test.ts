import { describe, expect, it } from "vitest";

import {
  evaluateRelativeDate,
  dayOfValue,
  dayInTimeZone,
  ehOpDeData,
} from "../../lib/followup/condicao-por-data";
import { conditionCheckSchema } from "../../lib/followup/graph-schema";
import { comparador } from "../../lib/followup/vocabulario";


const NIGHT_OF_BRASILIA = new Date("2026-10-16T02:00:00Z");
const MEDIUM_DAY = new Date("2026-10-15T15:00:00Z");
const SP = "America/Sao_Paulo";

describe("diaNoFuso — the calendar day is that of the organization, not UTC", () => {
  it("11pm in Brasília is still the 15th, although in UTC it is already the 16th", () => {
    expect(dayInTimeZone(NIGHT_OF_BRASILIA, SP)).toEqual({ ano: 2026, mes: 10, dia: 15 });
    expect(dayInTimeZone(NIGHT_OF_BRASILIA, "UTC")).toEqual({ ano: 2026, mes: 10, dia: 16 });
  });

  it("invalid or missing spindle falls into the product default, without launching", () => {
    expect(dayInTimeZone(MEDIUM_DAY, "Marte/Olympus")).toEqual({ ano: 2026, mes: 10, dia: 15 });
    expect(dayInTimeZone(MEDIUM_DAY, null)).toEqual({ ano: 2026, mes: 10, dia: 15 });
    expect(dayInTimeZone(MEDIUM_DAY, undefined)).toEqual({ ano: 2026, mes: 10, dia: 15 });
  });
});

describe("diaOfValor — what counts as a date", () => {
  it("accepts pure date and ISO with time", () => {
    expect(dayOfValue("2026-10-15")).toEqual({ ano: 2026, mes: 10, dia: 15 });
    expect(dayOfValue("2026-10-15T23:30:00-03:00")).toEqual({ ano: 2026, mes: 10, dia: 15 });
    expect(dayOfValue(" 2026-10-15 ")).toEqual({ ano: 2026, mes: 10, dia: 15 });
  });

  it("refuses IMPOSSIBLE date instead of normalizing in silence", () => {


    expect(dayOfValue("2026-02-31")).toBeNull();
    expect(dayOfValue("2026-13-01")).toBeNull();
  });

  it("refuses what is not a date", () => {
    expect(dayOfValue(undefined)).toBeNull();
    expect(dayOfValue(null)).toBeNull();
    expect(dayOfValue("")).toBeNull();
    expect(dayOfValue("coming soon")).toBeNull();
    expect(dayOfValue(15)).toBeNull();
    expect(dayOfValue({ fim: "2026-10-15" })).toBeNull();
    expect(dayOfValue(new Date("nada"))).toBeNull();
  });
});

describe("passed_ha — has the trial period ended?", () => {
  const endTest = (data: string, days: number, now = MEDIUM_DAY) =>
    evaluateRelativeDate({ valor: data, op: "passou_ha", dias: days, agora: now, fuso: SP });

  it("THE END DATE IS TODAY and the deadline is 0: FINISHED", () => {
    expect(endTest("2026-10-15", 0)).toBe(true);
  });

  it("ends today at 11pm local: it's still today, and it's over", () => {
    expect(endTest("2026-10-15", 0, NIGHT_OF_BRASILIA)).toBe(true);
  });

  it("ends tomorrow: NOT finished — and this is where the spindle decides", () => {
    expect(endTest("2026-10-16", 0)).toBe(false);


    expect(endTest("2026-10-16", 0, NIGHT_OF_BRASILIA)).toBe(false);
    expect(
      evaluateRelativeDate({
        valor: "2026-10-16",
        op: "passou_ha",
        dias: 0,
        agora: NIGHT_OF_BRASILIA,
        fuso: "UTC",
      }),
    ).toBe(true);
  });

  it("passed 3 days ago: meets deadline of 0, 1, 2 and 3; does not comply 4", () => {
    expect(endTest("2026-10-12", 0)).toBe(true);
    expect(endTest("2026-10-12", 3)).toBe(true);
    expect(endTest("2026-10-12", 4)).toBe(false);
  });
});

describe("default_to — the touch BEFORE the due date", () => {
  const missing = (data: string, days: number) =>
    evaluateRelativeDate({ valor: data, op: "falta_para", dias: days, agora: MEDIUM_DAY, fuso: SP });

  it("3 days left: complete 0, 1, 2 and 3; does not comply 4", () => {
    expect(missing("2026-10-18", 3)).toBe(true);
    expect(missing("2026-10-18", 4)).toBe(false);
    expect(missing("2026-10-18", 0)).toBe(true);
  });

  it("date that has already passed does not meet any future deadline", () => {
    expect(missing("2026-10-10", 0)).toBe(false);
  });
});

describe("absence and garbage DO NOT authorize sending", () => {
  const cases: Array<[string, unknown]> = [
    ["campo nunca preenchido", undefined],
    ["campo apagado", null],
    ["texto vazio", ""],
    ["texto livre", "quando der"],
    ["data impossível", "2026-02-31"],
    ["number", 20261015],
    ["objeto", { quando: "2026-10-15" }],
  ];

  for (const [name, value] of cases) {
    it(`${name}: BOTH directions respond false`, () => {
      expect(evaluateRelativeDate({ valor: value, op: "passou_ha", dias: 0, agora: MEDIUM_DAY, fuso: SP })).toBe(false);
      expect(evaluateRelativeDate({ valor: value, op: "falta_para", dias: 0, agora: MEDIUM_DAY, fuso: SP })).toBe(false);
    });
  }

  it("term that is not a number from 0 upwards also responds false", () => {
    const base = { valor: "2026-10-01", op: "passou_ha" as const, agora: MEDIUM_DAY, fuso: SP };
    expect(evaluateRelativeDate({ ...base, dias: -1 })).toBe(false);
    expect(evaluateRelativeDate({ ...base, dias: "dois" })).toBe(false);
    expect(evaluateRelativeDate({ ...base, dias: Number.NaN })).toBe(false);
  });
});

describe("the rule contract in the graph", () => {
  const base = { field: "lead_date", op: "passou_ha", value: 0, key: "fim_teste" };

  it("accepts the rule of the real case", () => {
    expect(conditionCheckSchema.safeParse(base).success).toBe(true);
  });

  it("ACCEPT draft without the field filled in — the publisher demands it", () => {
    const { key: keyLocal, ...withoutKey } = base;
    expect(conditionCheckSchema.safeParse(withoutKey).success).toBe(true);
    expect(conditionCheckSchema.safeParse({ ...base, key: "   " }).success).toBe(true);
    expect(conditionCheckSchema.safeParse({ ...base, key: "" }).success).toBe(true);
  });

  it("empty key passes in the draft and it is the publish that refuses, with its own phrase", async () => {
    const { validateFlowForPublish } = await import("../../lib/followup/validate-publish");
    const graph = {
      nodes: [
        { id: "t", type: "trigger", label: "Começo", position: { x: 0, y: 0 }, config: {} },
        {
          id: "c",
          type: "condition",
          label: "Teste acabou?",
          position: { x: 0, y: 0 },
          config: { combinator: "and", checks: [{ ...base, key: "" }] },
        },
        { id: "f", type: "end", label: "End", position: { x: 0, y: 0 }, config: { outcome: "exhausted" } },
      ],
      edges: [
        { id: "e0", source: "t", target: "c", priority: 0, condition: { type: "always" } },
        { id: "e1", source: "c", target: "f", priority: 0, condition: { type: "cond_result", value: true } },
        { id: "e2", source: "c", target: "f", priority: 1, condition: { type: "cond_result", value: false } },
      ],
    };
    const r = validateFlowForPublish(graph as never, {} as never);
    expect(r.ok).toBe(false);
    const error = r.ok ? undefined : r.errors.find((e) => e.code === "campo_de_data_ausente");
    expect(error?.message).toBe("Regra 1: choose the deal field that holds the date.");
  });

  it("too long key fails with sentence in Portuguese, not with zod's raw error", () => {
    const r = conditionCheckSchema.safeParse({ ...base, key: "x".repeat(61) });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("Field name too long: at most 60 characters.");
  });

  it("refuses date rule with non-date operator", () => {
    expect(conditionCheckSchema.safeParse({ ...base, op: "eq" }).success).toBe(false);
  });

  it("refuses date operator in non-date field", () => {
    expect(
      conditionCheckSchema.safeParse({ field: "tag", op: "passou_ha", value: 0 }).success,
    ).toBe(false);
  });

  it("ACCEPT deadline in text in draft — clearing the field for retyping passes as empty", () => {


    expect(conditionCheckSchema.safeParse({ ...base, value: "0" }).success).toBe(true);
    expect(conditionCheckSchema.safeParse({ ...base, value: "" }).success).toBe(true);
  });

  it("the old rules remain valid, without key", () => {
    expect(
      conditionCheckSchema.safeParse({ field: "lead_stage", op: "eq", value: "abc" }).success,
    ).toBe(true);
  });
});

describe("the rule has a readable sentence (no raw uuid on the screen)", () => {
  it("ehOpDeData only recognizes both", () => {
    expect(ehOpDeData("passou_ha")).toBe(true);
    expect(ehOpDeData("falta_para")).toBe(true);
    expect(ehOpDeData("eq")).toBe(false);
  });

  it("deadline 0 is said as «today or already past», not as «0 days ago»", () => {
    expect(comparador("lead_date", "passou_ha").frase(0)).toBe("The field's date is today or has already passed");
  });

  it("singular and plural of the term", () => {
    expect(comparador("lead_date", "passou_ha").frase(1)).toContain("1 dia ");
    expect(comparador("lead_date", "passou_ha").frase(3)).toContain("3 dias");
  });

  it("both operators are OFFERED in the date rule and vetoed in the others", () => {
    expect(comparador("lead_date", "passou_ha").oferecido).toBe(true);
    expect(comparador("lead_date", "falta_para").oferecido).toBe(true);
    expect(comparador("tag", "passou_ha").oferecido).toBe(false);
    expect(comparador("lead_stage", "falta_para").oferecido).toBe(false);
  });
});

describe("publish refuses poorly assembled date rule", () => {
  it("rule without the business field is rejected with its own code", async () => {
    const { validateFlowForPublish } = await import("../../lib/followup/validate-publish");
    const graph = {
      nodes: [
        { id: "t", type: "trigger", label: "Começo", position: { x: 0, y: 0 }, config: {} },
        {
          id: "c",
          type: "condition",
          label: "Teste acabou?",
          position: { x: 0, y: 0 },
          config: { combinator: "and", checks: [{ field: "lead_date", op: "passou_ha", value: 0 }] },
        },
        { id: "f", type: "end", label: "End", position: { x: 0, y: 0 }, config: { outcome: "exhausted" } },
      ],
      edges: [
        { id: "e0", source: "t", target: "c", priority: 0, condition: { type: "always" } },
        { id: "e1", source: "c", target: "f", priority: 0, condition: { type: "cond_result", value: true } },
        { id: "e2", source: "c", target: "f", priority: 1, condition: { type: "cond_result", value: false } },
      ],
    };
    const r = validateFlowForPublish(graph as never, {} as never);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.some((e) => e.code === "campo_de_data_ausente")).toBe(true);
  });

  it("with the field filled in, the date rule is not a reason for refusal", async () => {
    const { validateFlowForPublish } = await import("../../lib/followup/validate-publish");
    const graph = {
      nodes: [
        { id: "t", type: "trigger", label: "Começo", position: { x: 0, y: 0 }, config: {} },
        {
          id: "c",
          type: "condition",
          label: "Teste acabou?",
          position: { x: 0, y: 0 },
          config: {
            combinator: "and",
            checks: [{ field: "lead_date", op: "passou_ha", value: 0, key: "fim_teste" }],
          },
        },
        { id: "f", type: "end", label: "End", position: { x: 0, y: 0 }, config: { outcome: "exhausted" } },
      ],
      edges: [
        { id: "e0", source: "t", target: "c", priority: 0, condition: { type: "always" } },
        { id: "e1", source: "c", target: "f", priority: 0, condition: { type: "cond_result", value: true } },
        { id: "e2", source: "c", target: "f", priority: 1, condition: { type: "cond_result", value: false } },
      ],
    };
    const r = validateFlowForPublish(graph as never, {} as never);
    const codes = r.ok ? [] : r.errors.map((e) => e.code);
    expect(codes).not.toContain("campo_de_data_ausente");
    expect(codes).not.toContain("empty_check_value");

    expect(codes).not.toContain("check_value_not_number");
  });
});

describe("the publish rejects what the draft allows to pass", () => {

  function graphWithRule(check: Record<string, unknown>) {
    return {
      nodes: [
        { id: "t", type: "trigger", label: "Começo", position: { x: 0, y: 0 }, config: {} },
        {
          id: "c",
          type: "condition",
          label: "Teste acabou?",
          position: { x: 0, y: 0 },
          config: { combinator: "and", checks: [check] },
        },
        { id: "f", type: "end", label: "End", position: { x: 0, y: 0 }, config: { outcome: "exhausted" } },
      ],
      edges: [
        { id: "e0", source: "t", target: "c", priority: 0, condition: { type: "always" } },
        { id: "e1", source: "c", target: "f", priority: 0, condition: { type: "cond_result", value: true } },
        { id: "e2", source: "c", target: "f", priority: 1, condition: { type: "cond_result", value: false } },
      ],
    };
  }

  const codes = async (check: Record<string, unknown>) => {
    const { validateFlowForPublish } = await import("../../lib/followup/validate-publish");
    const r = validateFlowForPublish(graphWithRule(check) as never, {} as never);
    return r.ok ? [] : r.errors.map((e) => e.code);
  };

  it("deadline in text is refused NO PUBLISH", async () => {
    expect(await codes({ field: "lead_date", op: "passou_ha", value: "", key: "fim_teste" })).toContain(
      "check_value_not_number",
    );
  });

  it("Negative deadline is refused NO PUBLISH", async () => {
    expect(await codes({ field: "lead_date", op: "passou_ha", value: -1, key: "fim_teste" })).toContain(
      "check_value_not_number",
    );
  });

  it("key with only spaces is refused NO PUBLISH", async () => {
    expect(await codes({ field: "lead_date", op: "passou_ha", value: 0, key: "   " })).toContain(
      "campo_de_data_ausente",
    );
  });
});
