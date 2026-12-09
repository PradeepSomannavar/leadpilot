import { describe, expect, it } from "vitest";

import type { OperationsDeps } from "@/lib/operations/entradas-automaticas";

import { listAutomaticRules } from "./regras-automaticas";


function databaseWith(rows: Array<Record<string, unknown>>): OperationsDeps["supabase"] {
  const chain = {
    select: () => chain,
    eq: () => chain,
    order: () => chain,
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({ data: rows, error: null }).then(resolve),
  };
  return { from: () => chain } as unknown as OperationsDeps["supabase"];
}

const deps = (rows: Array<Record<string, unknown>>) =>
  ({
    supabase: databaseWith(rows),
    organizationId: "org-1",
    actor: { type: "user", id: "u-1" },
    requestId: "req-1",
  }) as unknown as OperationsDeps;

const RULE = (conditions: unknown) => ({
  id: "r1",
  name: "Regra 1",
  is_active: true,
  trigger_event: "lead.created",
  conditions,
  actions: [{ type: "add_tag" }],
  last_run_at: null,
  run_count: 0,
  last_change_actor_kind: null,
  last_change_at: null,
});

const count = async (conditions: unknown) => {
  const rules = await listAutomaticRules(deps([RULE(conditions)]));
  return rules[0]!.quantidade_de_condicoes;
};

describe("quantidade_de_condicoes (#2727)", () => {
  it("conta the lista simples how sempre contou", async () => {
    expect(await count([])).toBe(0);
    expect(await count([{ field: "a", op: "eq", value: "1" }])).toBe(1);
  });

  it("conta 2 num grupo `{any:[…]}` — before devolvia 0", async () => {
    expect(
      await count({
        any: [
          { field: "a", op: "eq", value: "1" },
          { field: "b", op: "gte", value: "5" },
        ],
      }),
    ).toBe(2);
  });

  it("conta the folhas of the grupo `{all:[…]}`", async () => {
    expect(
      await count({
        all: [
          { field: "a", op: "is_empty", value: "" },
          { field: "b", op: "eq", value: "2" },
          { field: "c", op: "eq", value: "3" },
        ],
      }),
    ).toBe(3);
  });

  it("what nãthe é lista nem grupo conta 0, without estourar the listagem", async () => {
    expect(await count(null)).toBe(0);
    expect(await count(undefined)).toBe(0);
    expect(await count("lixo")).toBe(0);
  });
});
