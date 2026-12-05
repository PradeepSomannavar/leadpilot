import { describe, expect, it } from "vitest";

import { pipelineFields } from "@/lib/leads/campos-do-funil";
import { validateRequiredFields } from "@/lib/leads/campos-exigidos";
import {
  campoVisivel,
  camposVisiveis,
  condicoesDeclaradas,
  mostrarQuandoSchema,
} from "@/lib/schemas/mostrar-quando";
import { customFieldSchema, pipelineConfigPatchSchema } from "@/lib/schemas/settings";

const TYPE = "tipo_servico";
const AEREO = "Passagem aérea";
const PACKAGE = "Pacote";

const FIRST = { campo: TYPE, operador: "contem" as const, valor: AEREO };
const SECOND = { campo: TYPE, operador: "contem" as const, valor: PACKAGE };
const OR = { modo: "qualquer" as const, condicoes: [FIRST, SECOND] };

const STAGE = "55555555-5555-4555-8555-555555555555";

const fieldOfFlight = (showWhen: unknown, extra: Record<string, unknown> = {}) => ({
  key: "localizador",
  label: "Localizador do voo",
  type: "text" as const,
  mostrar_quando: showWhen,
  ...extra,
});

describe("mostrar_quando condition lists — schema (#4041)", () => {
  it("Accepts qualquer mode and omitted mode, defaulting to any", () => {
    expect(mostrarQuandoSchema.safeParse(OR).success).toBe(true);
    expect(mostrarQuandoSchema.safeParse({ condicoes: [FIRST, SECOND] }).success).toBe(true);
    expect(
      customFieldSchema.safeParse(fieldOfFlight(OR)).success,
      "customFieldSchema descartaria a chave e a tela mostraria tudo",
    ).toBe(true);
  });

  it("Accepts todas AND mode as the requested convenience", () => {
    expect(mostrarQuandoSchema.safeParse({ modo: "todas", condicoes: [FIRST, SECOND] }).success).toBe(
      true,
    );
  });

  it("Rejects EMPTY and incomplete lists rather than saving a never-matching rule", () => {
    expect(mostrarQuandoSchema.safeParse({ modo: "qualquer", condicoes: [] }).success).toBe(false);
    expect(
      mostrarQuandoSchema.safeParse({ condicoes: [{ campo: TYPE, operador: "contem" }] }).success,
    ).toBe(false);
    expect(mostrarQuandoSchema.safeParse({ condicoes: [{ operador: "igual", valor: "x" }] }).success).toBe(
      false,
    );
  });

  it("Existing pipelines remain ACCEPTED with single conditions in both formats", () => {
    expect(mostrarQuandoSchema.safeParse({ campo: TYPE, operador: "contem", valor: AEREO }).success).toBe(
      true,
    );
    expect(mostrarQuandoSchema.safeParse({ campo: TYPE, contem: AEREO }).success).toBe(true);
    expect(customFieldSchema.safeParse(fieldOfFlight({ campo: TYPE, contem: AEREO })).success).toBe(true);
  });
});

describe("OR evaluation — three literal-value cases (#4041)", () => {
  it("The FIRST condition alone matches its own value", () => {
    expect(campoVisivel(FIRST, { [TYPE]: AEREO })).toBe(true);
  });

  it("The SECOND condition alone matches its own value", () => {
    expect(campoVisivel(SECOND, { [TYPE]: PACKAGE })).toBe(true);
  });

  it("GREEN 1 — Passagem aérea matches only the first condition and SHOWS the field", () => {
    const values = { [TYPE]: AEREO };
    expect(campoVisivel(FIRST, values), "primeira deveria casar").toBe(true);
    expect(campoVisivel(SECOND, values), "segunda não deveria casar").toBe(false);
    expect(campoVisivel(OR, values)).toBe(true);
  });

  it("GREEN 2 — Pacote matches only the second condition and SHOWS the field", () => {
    const valuesLocal = { [TYPE]: PACKAGE };
    expect(campoVisivel(FIRST, valuesLocal)).toBe(false);
    expect(campoVisivel(SECOND, valuesLocal), "segunda deveria casar").toBe(true);
    expect(campoVisivel(OR, valuesLocal)).toBe(true);
  });

  it("GREEN 3 — Hospedagem matches NEITHER condition and HIDES the field", () => {
    const valuesLocal2 = { [TYPE]: "Hospedagem" };
    expect(campoVisivel(FIRST, valuesLocal2)).toBe(false);
    expect(campoVisivel(SECOND, valuesLocal2)).toBe(false);
    expect(campoVisivel(OR, valuesLocal2)).toBe(false);
  });

  it("A selected multiselect item suffices; saved lists are read item by item", () => {
    expect(campoVisivel(OR, { [TYPE]: [PACKAGE, "Hotel"] })).toBe(true);
    expect(campoVisivel(OR, { [TYPE]: ["Hotel", "Seguro"] })).toBe(false);
  });

  it("todas AND mode shows only when both match", () => {
    const E = { modo: "todas", condicoes: [FIRST, SECOND] };
    expect(campoVisivel(E, { [TYPE]: AEREO })).toBe(false);
    expect(campoVisivel(E, { [TYPE]: [AEREO, PACKAGE] })).toBe(true);
  });

  it("An empty controller matches no condition and hides the field", () => {
    expect(campoVisivel(OR, {})).toBe(false);
    expect(campoVisivel(OR, { [TYPE]: null })).toBe(false);
    expect(campoVisivel(OR, { [TYPE]: "" })).toBe(false);
  });

  it("Case and accents do not decide: passagem AEREA matches Passagem aérea", () => {
    expect(campoVisivel(OR, { [TYPE]: "  passagem AEREA " })).toBe(true);
  });
});

describe("List-based visible-field rules shared by screen and server (#4041)", () => {
  const fieldsLocal = [
    {
      key: TYPE,
      label: "Tipo de serviço",
      type: "select" as const,
      options: [
        { value: "passagem-aerea", label: AEREO },
        { value: "pacote", label: PACKAGE },
        { value: "hospedagem", label: "Hospedagem" },
      ],
    },
    fieldOfFlight(OR),
    { key: "hotel", label: "Hotel", type: "text" as const, mostrar_quando: { campo: TYPE, contem: "Hospedagem" } },
  ];

  it("Hides on lodging cards and appears on package and flight cards", () => {
    expect(camposVisiveis(fieldsLocal, { [TYPE]: "Hospedagem" }).map((c) => c.key)).toEqual([TYPE, "hotel"]);
    expect(camposVisiveis(fieldsLocal, { [TYPE]: PACKAGE }).map((c) => c.key)).toEqual([TYPE, "localizador"]);
    expect(camposVisiveis(fieldsLocal, { [TYPE]: AEREO }).map((c) => c.key)).toEqual([TYPE, "localizador"]);
  });

  it("Hiding is not clearing: saved values remain byte-identical", () => {
    const record: Record<string, unknown> = { [TYPE]: "Hospedagem", localizador: "ABC123" };
    const before = JSON.stringify(record);
    camposVisiveis(fieldsLocal, record);
    expect(JSON.stringify(record)).toBe(before);
  });

  it("Legacy single-condition JSON still hides and shows identically", () => {
    const oldItems = [fieldsLocal[0]!, fieldOfFlight({ campo: TYPE, contem: AEREO })];
    expect(camposVisiveis(oldItems, { [TYPE]: PACKAGE }).map((c) => c.key)).toEqual([TYPE]);
    expect(camposVisiveis(oldItems, { [TYPE]: AEREO }).map((c) => c.key)).toEqual([TYPE, "localizador"]);
  });

  it("A HIDDEN controller cannot answer, but another OR condition can", () => {
    const dependents = [
      { key: TYPE, label: "Tipo de serviço", type: "select" as const },
      { key: "tem_aereo", label: "Tem aéreo?", type: "boolean" as const, mostrar_quando: { campo: TYPE, igual: "Pacote" } },
      { key: "localizador", label: "Localizador", type: "text" as const, mostrar_quando: { modo: "qualquer" as const, condicoes: [
        { campo: "tem_aereo", igual: true },
        { campo: TYPE, igual: "Hospedagem" },
      ] } },
    ];
    const withPackage = camposVisiveis(dependents, { [TYPE]: "Pacote", tem_aereo: false, localizador: "XYZ" });
    expect(withPackage.map((c) => c.key)).toEqual([TYPE, "tem_aereo"]);
    const withHosting = camposVisiveis(dependents, { [TYPE]: "Hospedagem", localizador: "" });
    expect(withHosting.map((c) => c.key)).toEqual([TYPE, "localizador"]);
  });

  it("Cycles with TWO controlling conditions still terminate without trapping fields", () => {
    const loop = [
      { key: "a", label: "A", type: "text" as const, mostrar_quando: { modo: "qualquer" as const, condicoes: [
        { campo: "b", igual: "x" },
        { campo: "c", igual: "y" },
      ] } },
      { key: "b", label: "B", type: "text" as const, mostrar_quando: { campo: "a", igual: "z" } },
      { key: "c", label: "C", type: "text" as const },
    ];
    expect(camposVisiveis(loop, {}).map((c) => c.key)).toEqual(["a", "b", "c"]);
  });
});

describe("Screen rows versus JSON items (#4041)", () => {
  it("The blank add-condition row REMAINS on screen until save", () => {
    const withBlank = { modo: "qualquer" as const, condicoes: [FIRST, { campo: "" }] };
    expect(condicoesDeclaradas(withBlank)).toHaveLength(2);
    expect(condicoesDeclaradas(withBlank)[1]).toEqual({ campo: "", operador: "igual" });
    expect(condicoesDeclaradas({})).toEqual([]);
    const inMiddle = { modo: "qualquer" as const, condicoes: [FIRST, { campo: "" }, SECOND] };
    expect(condicoesDeclaradas(inMiddle).map((c) => c.campo)).toEqual([TYPE, "", TYPE]);
  });
});

describe("Opposite sides (#4041)", () => {
  it("(a) Legacy single conditions remain accepted and evaluated identically", () => {
    expect(campoVisivel({ campo: TYPE, contem: AEREO }, { [TYPE]: AEREO })).toBe(true);
    expect(campoVisivel({ campo: TYPE, contem: AEREO }, { [TYPE]: PACKAGE })).toBe(false);
    expect(campoVisivel({ campo: TYPE, operador: "igual", valor: AEREO }, { [TYPE]: AEREO })).toBe(true);
  });

  it("(b) EMPTY lists fail open rather than hiding fields, and schema rejects saving", () => {
    expect(campoVisivel({ modo: "qualquer", condicoes: [] }, { [TYPE]: "Hospedagem" })).toBe(true);
    expect(mostrarQuandoSchema.safeParse({ modo: "qualquer", condicoes: [] }).success).toBe(false);
  });

  it("(c) A condition referencing a NONEXISTENT field shows the field without crashing", () => {
    const fieldsLocal2 = [
      fieldOfFlight({ modo: "qualquer", condicoes: [
        { campo: "campo_apagado", contem: "Pacote" },
        { campo: "outro_apagado", contem: AEREO },
      ] }),
    ];
    expect(() => camposVisiveis(fieldsLocal2, {})).not.toThrow();
    expect(camposVisiveis(fieldsLocal2, {}).map((c) => c.key)).toEqual(["localizador"]);
    expect(() => campoVisivel({ condicoes: [{ campo: "nao_existe", igual: "x" }] }, {})).not.toThrow();
    expect(campoVisivel({ condicoes: [{ campo: "nao_existe", igual: "x" }] }, {})).toBe(false);
  });

  it("(d) Invalid operators REJECT through safeParse, not exceptions", () => {
    const invalid = fieldOfFlight({ modo: "qualquer", condicoes: [
      { campo: TYPE, operador: "contem_tudo", valor: AEREO },
    ] });
    expect(() => customFieldSchema.safeParse(invalid)).not.toThrow();
    expect(customFieldSchema.safeParse(invalid).success).toBe(false);
    expect(pipelineConfigPatchSchema.safeParse({ fields: [invalid] }).success).toBe(false);
    expect(pipelineConfigPatchSchema.safeParse({ fields: [fieldOfFlight(OR)] }).success).toBe(true);
    expect(pipelineFields({ fields: [invalid] })).toEqual([]);
  });

  it("(e) List-HIDDEN fields are NOT required by server validation", () => {
    const settings = {
      fields: [
        {
          key: TYPE,
          label: "Tipo de serviço",
          type: "select",
          options: [
            { value: "aereo", label: AEREO },
            { value: "pacote", label: PACKAGE },
            { value: "hospedagem", label: "Hospedagem" },
          ],
        },
        fieldOfFlight(OR, { obrigatorio_em: { etapas: [STAGE] } }),
      ],
    };

    const hosting = validateRequiredFields({
      lead: { custom_fields: { [TYPE]: "Hospedagem" } },
      settingsDoFunil: settings,
      destino: { stageId: STAGE },
    });
    expect(hosting.faltando).toEqual([]);

    const packageLocal = validateRequiredFields({
      lead: { custom_fields: { [TYPE]: "Pacote" } },
      settingsDoFunil: settings,
      destino: { stageId: STAGE },
    });
    expect(packageLocal.faltando.map((c) => c.chave)).toEqual(["localizador"]);

    const filled = validateRequiredFields({
      lead: { custom_fields: { [TYPE]: "Pacote", localizador: "XYZ987" } },
      settingsDoFunil: settings,
      destino: { stageId: STAGE },
    });
    expect(filled.faltando).toEqual([]);
  });
});
