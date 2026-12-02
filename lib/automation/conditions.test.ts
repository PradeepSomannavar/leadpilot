import { describe, it, expect } from "vitest";
import {
  OPERADORES_SEM_VALOR,
  conditionsSchema,
  contarCondicoes,
  evaluateConditions,
  resolveField,
} from "@/lib/automation/conditions";

const ctx = {
  event: { to_stage_id: "s2", added_tags: ["vip", "novo"] },
  lead: { title: "Ana", custom_fields: { utm_source: "instagram" }, value_cents: 5000 },
};

describe("resolveField", () => {
  it("nested path", () => expect(resolveField(ctx, "lead.custom_fields.utm_source")).toBe("instagram"));
  it("missing path → undefined", () => expect(resolveField(ctx, "lead.nope.x")).toBeUndefined());
});

describe("evaluateConditions", () => {
  it("empty list → true (unconditional rule always fires)", () =>
    expect(evaluateConditions([], ctx)).toBe(true));
  it("string eq", () =>
    expect(evaluateConditions([{ field: "event.to_stage_id", op: "eq", value: "s2" }], ctx)).toBe(true));
  it("eq with numeric coercion for UI string values", () =>
    expect(evaluateConditions([{ field: "lead.value_cents", op: "eq", value: "5000" }], ctx)).toBe(true));
  it("neq", () =>
    expect(evaluateConditions([{ field: "event.to_stage_id", op: "neq", value: "s1" }], ctx)).toBe(true));
  it("contains on an array", () =>
    expect(evaluateConditions([{ field: "event.added_tags", op: "contains", value: "vip" }], ctx)).toBe(true));
  it("contains on a string (case-insensitive)", () =>
    expect(evaluateConditions([{ field: "lead.custom_fields.utm_source", op: "contains", value: "INSTA" }], ctx)).toBe(true));

  const withTags = (tags: string[]) => ({ event: { added_tags: tags } });
  it("list contains matches a tag with different casing", () =>
    expect(
      evaluateConditions([{ field: "event.added_tags", op: "contains", value: "Google" }], withTags(["google"])),
    ).toBe(true));
  it("list contains does NOT match part of a tag", () =>
    expect(
      evaluateConditions([{ field: "event.added_tags", op: "contains", value: "Google" }], withTags(["Google Ads"])),
    ).toBe(false));
  it("list contains does NOT match text inside a tag", () =>
    expect(
      evaluateConditions([{ field: "event.added_tags", op: "contains", value: "google" }], withTags(["tráfego google"])),
    ).toBe(false));
  it("list contains does NOT match another tag's prefix", () =>
    expect(
      evaluateConditions([{ field: "event.added_tags", op: "contains", value: "vip" }], withTags(["vip ouro"])),
    ).toBe(false));
  it("TEXT contains still performs substring matching", () =>
    expect(
      evaluateConditions(
        [{ field: "event.event_type_name", op: "contains", value: "manutenção" }],
        { event: { event_type_name: "Manutenção preventiva" } },
      ),
    ).toBe(true));
  it("list contains does NOT match an unrelated tag", () =>
    expect(
      evaluateConditions([{ field: "event.added_tags", op: "contains", value: "Google" }], withTags(["indicação", "vip"])),
    ).toBe(false));
  it("AND across multiple conditions: one false condition rejects", () =>
    expect(
      evaluateConditions(
        [
          { field: "event.to_stage_id", op: "eq", value: "s2" },
          { field: "lead.title", op: "eq", value: "Bia" },
        ],
        ctx,
      ),
    ).toBe(false));
  it("missing field → false condition, not an error", () =>
    expect(evaluateConditions([{ field: "lead.ghost", op: "eq", value: "x" }], ctx)).toBe(false));
  it("missing field with neq → false (neq requires a present value)", () =>
    expect(evaluateConditions([{ field: "lead.ghost", op: "neq", value: "x" }], ctx)).toBe(false));

  const withText = (text: string) => ({ event: { body_preview: text } });

  it("text contains matches with and without accents in BOTH directions", () => {
    expect(
      evaluateConditions(
        [{ field: "event.body_preview", op: "contains", value: "anúncio" }],
        withText("vi o anuncio de voces"),
      ),
    ).toBe(true);
    expect(
      evaluateConditions(
        [{ field: "event.body_preview", op: "contains", value: "anuncio" }],
        withText("vi o anúncio de vocês"),
      ),
    ).toBe(true);
  });

  it("text contains: Olá matches Ola and olá!", () => {
    for (const written of ["Ola", "olá!", "OLÁ", "olá,"]) {
      expect(
        evaluateConditions(
          [{ field: "event.body_preview", op: "contains", value: "Olá" }],
          withText(`Oi, tudo bem? ${written}`),
        ),
        `"Olá" tinha de casar "${written}"`,
      ).toBe(true);
    }
  });

  it("text contains still rejects DIFFERENT content", () => {


    expect(
      evaluateConditions(
        [{ field: "event.body_preview", op: "contains", value: "anúncio" }],
        withText("quero uma proposta comercial"),
      ),
    ).toBe(false);
    expect(
      evaluateConditions(
        [{ field: "event.body_preview", op: "contains", value: "olá" }],
        withText("bom dia, tudo certo?"),
      ),
    ).toBe(false);
  });

  it("eq remains EXACT: accents and casing still matter; only contains normalizes spelling", () => {
    expect(
      evaluateConditions(
        [{ field: "event.body_preview", op: "eq", value: "anúncio" }],
        withText("anuncio"),
      ),
    ).toBe(false);
    expect(
      evaluateConditions(
        [{ field: "event.body_preview", op: "eq", value: "anuncio" }],
        withText("Anuncio"),
      ),
    ).toBe(false);
    expect(
      evaluateConditions(
        [{ field: "event.body_preview", op: "eq", value: "anuncio" }],
        withText("anuncio"),
      ),
    ).toBe(true);
  });

  it("list contains normalizes spelling but NOT whole-tag membership", () => {
    expect(
      evaluateConditions([{ field: "event.added_tags", op: "contains", value: "tráfego" }], withTags(["trafego"])),
    ).toBe(true);

    expect(
      evaluateConditions([{ field: "event.added_tags", op: "contains", value: "trafego" }], withTags(["trafego pago"])),
    ).toBe(false);
  });

  it("text contains matches ad messages even without punctuation", () => {
    for (const received of ["ola vi o anuncio", "ola, vi o anuncio", "Olá!! Vi o anúncio."]) {
      expect(
        evaluateConditions(
          [{ field: "event.body_preview", op: "contains", value: "Olá! vi o anúncio" }],
          withText(received),
        ),
        `"Olá! vi o anúncio" tinha de casar "${received}"`,
      ).toBe(true);
    }
    expect(
      evaluateConditions(
        [{ field: "event.body_preview", op: "contains", value: "pré-venda" }],
        withText("quero entrar na pre venda"),
      ),
    ).toBe(true);
  });

  it("text contains replaces punctuation with spaces without joining numbers or addresses", () => {
    expect(
      evaluateConditions(
        [{ field: "event.body_preview", op: "contains", value: "10,00" }],
        withText("o plano custa 1.000"),
      ),
    ).toBe(false);
    expect(
      evaluateConditions(
        [{ field: "event.body_preview", op: "contains", value: "@gmail.com" }],
        withText("meu email é fulanogmailcom"),
      ),
    ).toBe(false);
  });

  it("text contains: punctuation-only rules do not match every message", () => {


    expect(
      evaluateConditions([{ field: "event.body_preview", op: "contains", value: "?" }], withText("bom dia")),
    ).toBe(false);
    expect(
      evaluateConditions([{ field: "event.body_preview", op: "contains", value: "?" }], withText("tudo bem?")),
    ).toBe(true);
    expect(
      evaluateConditions([{ field: "event.added_tags", op: "contains", value: "!" }], withTags(["vip"])),
    ).toBe(false);
  });

  it("contains: removing accents does NOT merge distinct words", () => {
    expect(
      evaluateConditions([{ field: "event.body_preview", op: "contains", value: "coral" }], withText("meu coração")),
    ).toBe(false);
    expect(
      evaluateConditions([{ field: "event.body_preview", op: "contains", value: "coração" }], withText("meu coral")),
    ).toBe(false);
  });

  it("not_contains mirrors accented contains for text and lists", () => {


    expect(
      evaluateConditions([{ field: "event.body_preview", op: "not_contains", value: "coral" }], withText("meu coração")),
    ).toBe(true);
    expect(
      evaluateConditions([{ field: "event.body_preview", op: "not_contains", value: "ACAO" }], withText("minha ação")),
    ).toBe(false);
    expect(
      evaluateConditions([{ field: "event.added_tags", op: "not_contains", value: "trafego" }], withTags(["tráfego"])),
    ).toBe(false);
    expect(
      evaluateConditions([{ field: "event.added_tags", op: "not_contains", value: "tráfego" }], withTags(["vip"])),
    ).toBe(true);
  });

  it("strict controls: numbers, dates and IDs do NOT use contains normalization", () => {
    const fields = {
      lead: { valor_cents: 5000 },
      event: { sent_at: "2026-10-31" },
      contact: { id: "AbC-1" },
    };
    const evaluate = (conditions: Parameters<typeof evaluateConditions>[0]) =>
      evaluateConditions(conditions, fields);

    expect(evaluate([{ field: "lead.valor_cents", op: "eq", value: "5000" }])).toBe(true);
    expect(evaluate([{ field: "lead.valor_cents", op: "eq", value: "5.000" }])).toBe(false);
    expect(evaluate([{ field: "event.sent_at", op: "eq", value: "2026-10-31" }])).toBe(true);
    expect(evaluate([{ field: "event.sent_at", op: "eq", value: "31/10/2026" }])).toBe(false);
    expect(evaluate([{ field: "contact.id", op: "eq", value: "AbC-1" }])).toBe(true);
    expect(evaluate([{ field: "contact.id", op: "eq", value: "abc-1" }])).toBe(false);
  });
});

describe("new operators (#2727)", () => {
  const context = {
    lead: {
      nome: "Ana",
      obs: "",
      tags: ["vip"],
      vazias: [] as string[],
      idade: 30,
      nascimento: "1996-03-10",
      valor_cents: 5000,
      ativo: false,
    },
    contato: {},
  };

  const withValue = (cond: Parameters<typeof evaluateConditions>[0]) => evaluateConditions(cond, context);

  it("text not_contains is the inverse of contains", () => {
    expect(withValue([{ field: "lead.nome", op: "not_contains", value: "Bia" }])).toBe(true);
    expect(withValue([{ field: "lead.nome", op: "not_contains", value: "AN" }])).toBe(false);
  });

  it("list not_contains means nonmembership using the same item rule as contains", () => {
    expect(withValue([{ field: "lead.tags", op: "not_contains", value: "vip" }])).toBe(false);
    expect(withValue([{ field: "lead.tags", op: "not_contains", value: "vip ouro" }])).toBe(true);
  });

  it("is_empty: true for missing fields, empty strings and empty lists", () => {
    expect(withValue([{ field: "lead.ghost", op: "is_empty", value: "" }])).toBe(true);
    expect(withValue([{ field: "lead.obs", op: "is_empty", value: "" }])).toBe(true);
    expect(withValue([{ field: "lead.vazias", op: "is_empty", value: "" }])).toBe(true);
  });

  it("is_empty: FALSE for present values, including 0 and false", () => {
    expect(withValue([{ field: "lead.nome", op: "is_empty", value: "" }])).toBe(false);
    expect(withValue([{ field: "lead.valor_cents", op: "is_empty", value: "" }])).toBe(false);
    expect(withValue([{ field: "lead.ativo", op: "is_empty", value: "" }])).toBe(false);
  });

  it("is_not_empty exactly mirrors is_empty", () => {
    expect(withValue([{ field: "lead.ghost", op: "is_not_empty", value: "" }])).toBe(false);
    expect(withValue([{ field: "lead.obs", op: "is_not_empty", value: "" }])).toBe(false);
    expect(withValue([{ field: "lead.nome", op: "is_not_empty", value: "" }])).toBe(true);
    expect(withValue([{ field: "lead.valor_cents", op: "is_not_empty", value: "" }])).toBe(true);
  });

  it("numeric comparisons: gt/gte/lt/lte", () => {
    expect(withValue([{ field: "lead.idade", op: "gt", value: "18" }])).toBe(true);
    expect(withValue([{ field: "lead.idade", op: "gt", value: "30" }])).toBe(false);
    expect(withValue([{ field: "lead.idade", op: "gte", value: "30" }])).toBe(true);
    expect(withValue([{ field: "lead.idade", op: "lt", value: "40" }])).toBe(true);
    expect(withValue([{ field: "lead.idade", op: "lte", value: "30" }])).toBe(true);
  });

  it("ISO-8601 date comparisons sort as text", () => {
    expect(withValue([{ field: "lead.nascimento", op: "gte", value: "1996-01-01" }])).toBe(true);
    expect(withValue([{ field: "lead.nascimento", op: "lt", value: "1996-01-01" }])).toBe(false);
    expect(withValue([{ field: "lead.nascimento", op: "lte", value: "1996-03-10" }])).toBe(true);
  });

  it("MISSING fields make every value-comparison operator FALSE", () => {
    const operators = ["eq", "neq", "contains", "not_contains", "gt", "gte", "lt", "lte"] as const;
    for (const op of operators) {
      expect(withValue([{ field: "lead.ghost", op, value: "x" }]), op).toBe(false);
    }
  });

  it("MISSING fields are decided ONLY by is_empty/is_not_empty", () => {
    expect(withValue([{ field: "lead.ghost", op: "is_empty", value: "" }])).toBe(true);
    expect(withValue([{ field: "lead.ghost", op: "is_not_empty", value: "" }])).toBe(false);
  });
});

describe("all/any groups and compatibility (#2727)", () => {
  const ctx = { a: 1, b: 2, c: 3, va: "10", vb: "5" };

  it("REGRESSION: simple list ≡ {all:[…]} — same truth value case by case", () => {
    const oldRule = [
      { field: "a", op: "eq" as const, value: "1" },
      { field: "c", op: "gt" as const, value: "2" },
    ];
    const asGroup = { all: oldRule };
    for (const scenario of [ctx, { a: 1, b: 2, c: 0 }, { a: 9, b: 2, c: 3 }]) {
      expect(evaluateConditions(oldRule, scenario)).toBe(
        evaluateConditions(asGroup, scenario),
      );
    }
    expect(evaluateConditions(oldRule, ctx)).toBe(true);
  });

  it("any: true when ANY child matches", () => {
    expect(
      evaluateConditions(
        { any: [
          { field: "a", op: "eq", value: "999" },
          { field: "b", op: "eq", value: "2" },
        ] },
        ctx,
      ),
    ).toBe(true);
    expect(
      evaluateConditions(
        { any: [
          { field: "a", op: "eq", value: "999" },
          { field: "b", op: "eq", value: "888" },
        ] },
        ctx,
      ),
    ).toBe(false);
  });

  it("all: false when any child fails", () => {
    expect(
      evaluateConditions(
        { all: [
          { field: "a", op: "eq", value: "1" },
          { field: "b", op: "eq", value: "999" },
        ] },
        ctx,
      ),
    ).toBe(false);
  });

  it("nesting: any within all and vice versa", () => {
    const nested = {
      all: [
        { field: "a", op: "eq" as const, value: "1" },
        {
          any: [
            { field: "b", op: "eq" as const, value: "2" },
            { field: "c", op: "eq" as const, value: "999" },
          ],
        },
      ],
    };
    expect(evaluateConditions(nested, ctx)).toBe(true);
    expect(evaluateConditions(nested, { a: 1, b: 0, c: 0 })).toBe(false);

    const other = {
      any: [
        { field: "a", op: "eq" as const, value: "999" },
        { all: [{ field: "b", op: "eq" as const, value: "2" }, { field: "c", op: "eq" as const, value: "3" }] },
      ],
    };
    expect(evaluateConditions(other, ctx)).toBe(true);
    expect(evaluateConditions(other, { a: 0, b: 2, c: 0 })).toBe(false);
  });

  it("empty group: all → true (vacuous truth), any → false", () => {
    expect(evaluateConditions({ all: [] }, ctx)).toBe(true);
    expect(evaluateConditions({ any: [] }, ctx)).toBe(false);
  });
});

describe("contarCondicoes (#2727)", () => {
  const row = { field: "a", op: "eq" as const, value: "1" };

  it("counts simple lists as before", () => {
    expect(contarCondicoes([])).toBe(0);
    expect(contarCondicoes([row])).toBe(1);
    expect(contarCondicoes([row, row, row])).toBe(3);
  });

  it("counts top-level group leaves — the case that returned 0", () => {
    expect(contarCondicoes({ any: [row, row] })).toBe(2);
    expect(contarCondicoes({ all: [row] })).toBe(1);
    expect(contarCondicoes({ any: [] })).toBe(0);
  });

  it("counts through nested groups", () => {
    expect(contarCondicoes({ all: [row, { any: [row, { all: [row] }] }] })).toBe(3);
  });

  it("non-list, non-group data counts as 0 without crashing", () => {
    expect(contarCondicoes(null as unknown as Parameters<typeof contarCondicoes>[0])).toBe(0);
    expect(contarCondicoes("lixo" as unknown as Parameters<typeof contarCondicoes>[0])).toBe(0);
  });
});

describe("OPERADORES_SEM_VALOR (#2727)", () => {
  it("exactly is_empty/is_not_empty — the operators requiring no value", () => {
    expect([...OPERADORES_SEM_VALOR].sort()).toEqual(["is_empty", "is_not_empty"]);
    expect(OPERADORES_SEM_VALOR.has("eq")).toBe(false);
    expect(OPERADORES_SEM_VALOR.has("is_empty")).toBe(true);
  });
});

describe("contact CPF columns in conditions", () => {
  const HASH = "a".repeat(64);
  const context = {
    contact: { email: "ana@example.com", cpf_hash: HASH, cpf_encrypted: "\\xc30d" },
  };

  it.each([
    ["contact.cpf_hash", "eq", HASH],
    ["contact.cpf_hash", "neq", "outro"],
    ["contact.cpf_hash", "contains", HASH.slice(0, 8)],
    ["contact.cpf_hash", "not_contains", "zzz"],
    ["contact.cpf_hash", "gt", "0"],
    ["contact.cpf_encrypted", "contains", "c30d"],
  ])("%s %s does not compare the value, and the boundary accepts the condition", (field, op, value) => {

    const conditions = conditionsSchema.parse([{ field, op, value }]);
    expect(evaluateConditions(conditions, context)).toBe(false);
  });

  it("filled and empty checks still respond", () => {
    const filled = [{ field: "contact.cpf_hash", op: "is_not_empty", value: "" }];
    const empty = [{ field: "contact.cpf_hash", op: "is_empty", value: "" }];
    expect(evaluateConditions(conditionsSchema.parse(filled), context)).toBe(true);
    expect(evaluateConditions(conditionsSchema.parse(empty), context)).toBe(false);
    expect(evaluateConditions(conditionsSchema.parse(empty), { contact: { cpf_hash: null } })).toBe(true);
  });

  it("CONTROL — another contact field still compares by value", () => {
    const conditions = [{ field: "contact.email", op: "eq" as const, value: "ana@example.com" }];
    expect(evaluateConditions(conditions, context)).toBe(true);
  });
});
