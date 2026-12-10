import { describe, expect, it } from "vitest";
import {
  contactCreateSchema,
  contactCreateSchemaForCountry,
  contactListQuerySchema,
  contactPatchSchema,
  contactPatchSchemaForCountry,
  isValidCpf,
  lgpdAnonymizeSchema,
} from "./contacts";
import { countryProfile } from "@/lib/legal/country-profile";
import { isFieldVisible, visibleFields, showWhenSchema } from "./mostrar-quando";
import { customFieldSchema } from "./settings";

describe("isValidCpf", () => {
  it("accepts a known-valid CPF", () => {
    expect(isValidCpf("52998224725")).toBe(true);
    expect(isValidCpf("11144477735")).toBe(true);
  });

  it("rejects repeated-digit CPFs", () => {
    expect(isValidCpf("00000000000")).toBe(false);
    expect(isValidCpf("11111111111")).toBe(false);
    expect(isValidCpf("99999999999")).toBe(false);
  });

  it("rejects invalid check digits", () => {
    expect(isValidCpf("52998224726")).toBe(false);
    expect(isValidCpf("12345678900")).toBe(false);
  });

  it("rejects wrong length / non-digits", () => {
    expect(isValidCpf("123")).toBe(false);
    expect(isValidCpf("abcdefghijk")).toBe(false);
    expect(isValidCpf("")).toBe(false);
  });

  it("normalizes formatting (dots/dashes)", () => {
    expect(isValidCpf("529.982.247-25")).toBe(true);
  });
});

describe("contactCreateSchema", () => {
  it("accepts minimal valid payload (defaults source=manual)", () => {
    const parsed = contactCreateSchema.parse({ name: "Ana" });
    expect(parsed.source).toBe("manual");
  });

  it("rejects non-E.164 phones", () => {
    const r = contactCreateSchema.safeParse({ phone_number: "11999998888" });
    expect(r.success).toBe(false);
  });

  it("accepts E.164 phones", () => {
    const r = contactCreateSchema.safeParse({ phone_number: "+5511999998888" });
    expect(r.success).toBe(true);
  });

  it("rejects malformed emails", () => {
    const r = contactCreateSchema.safeParse({ email: "not-an-email" });
    expect(r.success).toBe(false);
  });

  it("rejects invalid CPF", () => {
    const r = contactCreateSchema.safeParse({ cpf: "12345678900" });
    expect(r.success).toBe(false);
  });

  it("accepts valid CPF", () => {
    const r = contactCreateSchema.safeParse({ cpf: "52998224725" });
    expect(r.success).toBe(true);
  });

  it("rejects malformed birthdate", () => {
    const r = contactCreateSchema.safeParse({ birthdate: "01/01/1990" });
    expect(r.success).toBe(false);
  });

  it("Accepts custom fields as a JSON object", () => {
    const r = contactCreateSchema.safeParse({
      custom_fields: { segmento: "vip", score: 10, consentiu: true },
    });
    expect(r.success).toBe(true);
  });

  it("Rejects custom fields exceeding 32 KB", () => {
    const r = contactCreateSchema.safeParse({
      custom_fields: { observacao: "x".repeat(33_000) },
    });
    expect(r.success).toBe(false);
  });

  it("Rejects empty custom-field keys", () => {
    const r = contactCreateSchema.safeParse({ custom_fields: { "": "valor" } });
    expect(r.success).toBe(false);
  });
});

describe("National phones for Brazilian organizations (#3301)", () => {
  const BR = countryProfile("BR");
  const PT = countryProfile("PT");
  const create = contactCreateSchemaForCountry(BR);

  it("Accepts area code and masked/unmasked numbers, storing E.164 with +55", () => {
    const typed = {
      "(11) 99999-8888": "+5511999998888",
      "11 99999-8888": "+5511999998888",
      "11999998888": "+5511999998888",
      "(11) 3322-4455": "+551133224455",
      "1133224455": "+551133224455",
      "5511999998888": "+5511999998888",
      "55 11 99999-8888": "+5511999998888",
      "55 (11) 3322-4455": "+551133224455",
    };
    for (const [entry, expected] of Object.entries(typed)) {
      const r = create.safeParse({ phone_number: entry });
      expect(r.success, `recusou ${entry}`).toBe(true);
      expect(r.success && r.data.phone_number, entry).toBe(expected);
      expect(r.success && r.data.phone_number?.startsWith("+55")).toBe(true);
    }
  });

  it("Country PATCH uses the SAME normalization rules", () => {
    const r = contactPatchSchemaForCountry(BR).safeParse({ phone_number: "(11) 99999-8888" });
    expect(r.success).toBe(true);
    expect(r.success && r.data.phone_number).toBe("+5511999998888");
  });

  it("Masked numbers with + retain the supplied country code, never rewritten to +55", () => {
    const typedLocal = {
      "+1 (415) 555-1234": "+14155551234",
      "+33 1 23 45 67 89": "+33123456789",
      "+55 (11) 99999-8888": "+5511999998888",
    };
    for (const [entryLocal, expectedLocal] of Object.entries(typedLocal)) {
      const r = create.safeParse({ phone_number: entryLocal });
      expect(r.success && r.data.phone_number, entryLocal).toBe(expectedLocal);
    }
    expect(create.safeParse({ phone_number: "+12" }).success).toBe(false);
    expect(create.safeParse({ phone_number: "+55 (11) 99999-8888 ramal 22" }).success).toBe(false);
  });

  it("Existing E.164 remains accepted without rewriting", () => {
    const r = create.safeParse({ phone_number: "+5511999998888" });
    expect(r.success).toBe(true);
    expect(r.success && r.data.phone_number).toBe("+5511999998888");
  });

  it("Rejects invalid area codes and lengths with an example in the message", () => {
    for (const entryLocal2 of ["09999998888", "119999888", "119999988887", "abc"]) {
      const r = create.safeParse({ phone_number: entryLocal2 });
      expect(r.success, `aceitou ${entryLocal2}`).toBe(false);
      const messageLocal = r.success ? "" : (r.error.issues[0]?.message ?? "");
      expect(messageLocal, entryLocal2).toContain("area code");
      expect(messageLocal, entryLocal2).toContain(BR.telefoneExemplo);
      expect(messageLocal, entryLocal2).toContain("11999998888");
    }
  });

  it("Other-country organizations still accept ONLY full international format", () => {
    const createPT = contactCreateSchemaForCountry(PT);
    for (const entryLocal3 of ["11999998888", "(11) 99999-8888", "912345678"]) {
      expect(createPT.safeParse({ phone_number: entryLocal3 }).success, entryLocal3).toBe(false);
    }
    const ok = createPT.safeParse({ phone_number: "+351912345678" });
    expect(ok.success).toBe(true);
    expect(ok.success && ok.data.phone_number).toBe("+351912345678");
  });

  it("Without a profile, still requires + when organization context is unavailable", () => {
    expect(contactCreateSchema.safeParse({ phone_number: "11999998888" }).success).toBe(false);
    expect(contactCreateSchema.safeParse({ phone_number: "+5511999998888" }).success).toBe(true);
  });
});

describe("contactPatchSchema", () => {
  it("Does not materialize source=manual when PATCH omits source", () => {
    const parsed = contactPatchSchema.parse({ tags: ["vip"] });

    expect(parsed).toEqual({ tags: ["vip"] });
    expect("source" in parsed).toBe(false);
  });

  it("Does not materialize contact_type when PATCH omits type", () => {
    const parsed = contactPatchSchema.parse({ name: "Ana" });

    expect("contact_type" in parsed).toBe(false);
  });

  it("Accepts supplier PATCH (issue 3005)", () => {
    const parsed = contactPatchSchema.parse({ contact_type: "fornecedor" });

    expect(parsed.contact_type).toBe("fornecedor");
  });

  it("Rejects types unknown to the database CHECK", () => {
    expect(contactPatchSchema.safeParse({ contact_type: "transportadora" }).success).toBe(false);
    expect(contactCreateSchema.safeParse({ contact_type: "cliente" }).success).toBe(true);
  });
});

describe("contactListQuerySchema", () => {
  it("defaults limit to 50", () => {
    const r = contactListQuerySchema.parse({});
    expect(r.limit).toBe(50);
  });

  it("coerces limit string", () => {
    const r = contactListQuerySchema.parse({ limit: "25" });
    expect(r.limit).toBe(25);
  });

  it("rejects limit > 100", () => {
    const r = contactListQuerySchema.safeParse({ limit: "500" });
    expect(r.success).toBe(false);
  });

  it("defaults order_by and order_dir", () => {
    const r = contactListQuerySchema.parse({});
    expect(r.order_by).toBe("last_activity_at");
    expect(r.order_dir).toBe("desc");
  });

  it("accepts valid order_by", () => {
    const r = contactListQuerySchema.parse({ order_by: "display_name", order_dir: "asc" });
    expect(r.order_by).toBe("display_name");
    expect(r.order_dir).toBe("asc");
  });
});

describe("lgpdAnonymizeSchema", () => {
  it("requires justification with at least 10 chars", () => {
    const r = lgpdAnonymizeSchema.safeParse({
      contact_id: "00000000-0000-0000-0000-000000000000",
      justification: "curto",
    });
    expect(r.success).toBe(false);
  });

  it("requires uuid contact_id", () => {
    const r = lgpdAnonymizeSchema.safeParse({
      contact_id: "not-a-uuid",
      justification: "Solicitação formal LGPD do titular.",
    });
    expect(r.success).toBe(false);
  });

  it("accepts well-formed payload", () => {
    const r = lgpdAnonymizeSchema.safeParse({
      contact_id: "11111111-1111-4111-8111-111111111111",
      justification: "Solicitação formal LGPD do titular do dado.",
    });
    expect(r.success).toBe(true);
  });
});

describe("mostrar_quando — field condition (issue #2728)", () => {
  it("customFieldSchema accepts a declared conditional field", () => {
    const r = customFieldSchema.safeParse({
      key: "outro_servico",
      label: "Outro serviço (qual?)",
      type: "text",
      mostrar_quando: { campo: "tipo_servico", contem: "Other" },
    });
    expect(r.success).toBe(true);
  });

  it("Control: a field WITHOUT conditions remains accepted", () => {
    const r = customFieldSchema.safeParse({ key: "segmento", label: "Segment", type: "text" });
    expect(r.success).toBe(true);
  });

  it("mostrarQuandoSchema accepts all three operators in issue and pair formats", () => {
    expect(
      showWhenSchema.safeParse({ campo: "tipo_servico", contem: "Other" }).success,
    ).toBe(true);
    expect(showWhenSchema.safeParse({ campo: "tipo_servico", igual: "VIP" }).success).toBe(true);
    expect(showWhenSchema.safeParse({ campo: "criancas", maior_que: 0 }).success).toBe(true);
    expect(
      showWhenSchema.safeParse({ campo: "criancas", operador: "maior_que", valor: 1 })
        .success,
    ).toBe(true);
  });

  it("Rejects missing/unknown operators and blank values", () => {
    expect(showWhenSchema.safeParse({ campo: "tipo_servico" }).success).toBe(false);
    expect(
      showWhenSchema.safeParse({ campo: "tipo_servico", operador: "contem" }).success,
    ).toBe(false);
    expect(
      showWhenSchema.safeParse({ campo: "tipo_servico", diferente: "Other" }).success,
    ).toBe(false);
    expect(showWhenSchema.safeParse({ campo: "tipo_servico", contem: "   " }).success).toBe(
      false,
    );
    expect(showWhenSchema.safeParse({ operador: "igual", valor: "Other" }).success).toBe(false);
  });

  it("Without conditions, fields appear and existing pipelines remain byte-identical", () => {
    expect(isFieldVisible(undefined, {})).toBe(true);
    expect(isFieldVisible(null, { segmento: "vip" })).toBe(true);
  });

  it("igual matches saved values regardless of case or accents", () => {
    const condition = { campo: "tipo_servico", igual: "Internacional" };
    expect(isFieldVisible(condition, { tipo_servico: "Internacional" })).toBe(true);
    expect(isFieldVisible(condition, { tipo_servico: "  INTERNACIONAL " })).toBe(true);
    expect(isFieldVisible(condition, { tipo_servico: "Local" })).toBe(false);
  });

  it("contem matches inside text and multiselect lists", () => {
    const text = { campo: "tipo_servico", contem: "Outro" };
    expect(isFieldVisible(text, { tipo_servico: "Outro (especifique)" })).toBe(true);
    expect(isFieldVisible(text, { tipo_servico: "Limpeza" })).toBe(false);

    const list = { campo: "servicos", contem: "Montagem" };
    expect(isFieldVisible(list, { servicos: ["Desmontagem", "Montagem"] })).toBe(true);
    expect(isFieldVisible(list, { servicos: ["Desmontagem"] })).toBe(false);
  });

  it("maior_que compares numbers; 0 is populated, not absent", () => {
    const conditionLocal = { campo: "criancas", maior_que: 0 };
    expect(isFieldVisible(conditionLocal, { criancas: 2 })).toBe(true);
    expect(isFieldVisible(conditionLocal, { criancas: "3" })).toBe(true);
    expect(isFieldVisible(conditionLocal, { criancas: 0 })).toBe(false);
    expect(isFieldVisible(conditionLocal, { criancas: -1 })).toBe(false);
  });

  it("An empty controlling field hides the dependent field", () => {
    const conditionLocal2 = { campo: "tipo_servico", contem: "Other" };
    expect(isFieldVisible(conditionLocal2, {})).toBe(false);
    expect(isFieldVisible(conditionLocal2, { tipo_servico: null })).toBe(false);
    expect(isFieldVisible(conditionLocal2, { tipo_servico: "   " })).toBe(false);
    expect(isFieldVisible(conditionLocal2, { tipo_servico: [] })).toBe(false);
  });

  it("Unreadable conditions show the field rather than hiding data because of malformed jsonb", () => {
    expect(isFieldVisible({ campo: "tipo_servico" }, { tipo_servico: "Other" })).toBe(true);
    expect(isFieldVisible("x", {})).toBe(true);
    expect(isFieldVisible({ campo: "", igual: "Other" }, {})).toBe(true);
  });
});

describe("Visible fields disappear from the screen without deleting stored data (#2728)", () => {
  const fields = [
    { key: "tipo_servico", label: "Tipo de serviço", type: "select" as const },
    {
      key: "outro_servico",
      label: "Outro serviço (qual?)",
      type: "text" as const,
      mostrar_quando: { campo: "tipo_servico", contem: "Other" },
    },
    { key: "criancas", label: "Crianças", type: "number" as const },
    {
      key: "idade_1",
      label: "Idade da 1ª criança",
      type: "number" as const,
      mostrar_quando: { campo: "criancas", maior_que: 0 },
    },
  ];

  it("CASE: unmet condition hides the field while retaining its saved value", () => {
    const record = {
      tipo_servico: "Limpeza",
      outro_servico: "Piscina",
      criancas: 0,
      idade_1: 7,
    };
    const before = JSON.stringify(record);

    const visibleItems = visibleFields(fields, record).map((c) => c.key);

    expect(visibleItems).not.toContain("outro_servico");
    expect(visibleItems).not.toContain("idade_1");
    expect(visibleItems).toEqual(["tipo_servico", "criancas"]);

    expect(JSON.stringify(record)).toBe(before);
    expect(record).toEqual({
      tipo_servico: "Limpeza",
      outro_servico: "Piscina",
      criancas: 0,
      idade_1: 7,
    });
  });

  it("A met condition restores both conditional fields", () => {
    const visibleItemsLocal = visibleFields(fields, {
      tipo_servico: "Other",
      criancas: 2,
    }).map((c) => c.key);
    expect(visibleItemsLocal).toEqual(["tipo_servico", "outro_servico", "criancas", "idade_1"]);
  });

  it("Filtering does not rewrite field definitions", () => {
    const beforeLocal = JSON.stringify(fields);
    visibleFields(fields, {});
    expect(JSON.stringify(fields)).toBe(beforeLocal);
  });

  it("API saves hidden-field values; hidden does not mean deleted", () => {
    const r = contactCreateSchema.safeParse({
      name: "Ana",
      custom_fields: { tipo_servico: "Limpeza", outro_servico: "Piscina" },
    });
    expect(r.success).toBe(true);
    expect(r.success && r.data.custom_fields).toEqual({
      tipo_servico: "Limpeza",
      outro_servico: "Piscina",
    });
  });
});

describe("Visible-field rules consider the LIST: deletion, cycles and hidden controllers", () => {
  const textLocal = (key: string, showWhen?: unknown) => ({
    key,
    label: key,
    type: "text" as const,
    ...(showWhen ? { mostrar_quando: showWhen } : {}),
  });

  it("Deleted/renamed controllers make conditions unreadable and show the dependent field", () => {
    const fieldsLocal = [textLocal("outro", { campo: "tipo_apagado", contem: "Other" })];
    expect(visibleFields(fieldsLocal, { outro: "valor antigo" }).map((c) => c.key)).toEqual(["outro"]);
  });

  it("Cycles A↔B and A→B→C→A never trap fields hidden", () => {
    const two = [textLocal("a", { campo: "b", igual: "x" }), textLocal("b", { campo: "a", igual: "y" })];
    expect(visibleFields(two, {}).map((c) => c.key)).toEqual(["a", "b"]);
    const three = [
      textLocal("a", { campo: "c", igual: "1" }),
      textLocal("b", { campo: "a", igual: "1" }),
      textLocal("c", { campo: "b", igual: "1" }),
      textLocal("d", { campo: "a", igual: "1" }),
    ];
    expect(visibleFields(three, {}).map((c) => c.key)).toEqual(["a", "b", "c"]);
    expect(visibleFields(three, { a: "1" }).map((c) => c.key)).toEqual(["a", "b", "c", "d"]);
  });

  it("A hidden controller hides its dependent even with an old matching value", () => {
    const fieldsLocal2 = [
      textLocal("tipo"),
      textLocal("detalhe", { campo: "tipo", igual: "Other" }),
      textLocal("sub", { campo: "detalhe", contem: "piscina" }),
    ];
    const recordLocal = { tipo: "Limpeza", detalhe: "piscina grande" };
    expect(visibleFields(fieldsLocal2, recordLocal).map((c) => c.key)).toEqual(["tipo"]);
    expect(visibleFields(fieldsLocal2, { ...recordLocal, tipo: "Other" }).map((c) => c.key)).toEqual([
      "tipo",
      "detalhe",
      "sub",
    ]);
  });
});
