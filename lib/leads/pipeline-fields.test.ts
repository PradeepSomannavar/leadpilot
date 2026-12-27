import { describe, expect, it } from "vitest";

import {
  isContactField,
  dealDateFields,
  pipelineFields,
  fieldsByScope,
  fieldScope,
  settingsDoEmbed,
} from "./pipeline-fields";
import { customFieldSchema } from "@/lib/schemas/settings";

describe("camposDoFunil", () => {
  it("ignores entries failing schema", () => {
    expect(
      pipelineFields({
        fields: [{ key: "endereco", label: "Address", type: "text" }, { key: "??" }],
      }),
    ).toEqual([{ key: "endereco", label: "Address", type: "text" }]);
  });
});

describe("settingsDoEmbed", () => {
  it("reads PostgREST to-one object", () => {
    expect(
      settingsDoEmbed({ settings: { fields: [{ key: "empresa", label: "Business", type: "text" }] } }),
    ).toEqual({ fields: [{ key: "empresa", label: "Business", type: "text" }] });
  });

  it("reads first array item when relationship returns array", () => {
    expect(settingsDoEmbed([{ settings: { fields: [] } }])).toEqual({ fields: [] });
  });

  it("garbage becomes null: dashboard shows default fields, does not crash", () => {
    expect(settingsDoEmbed(null)).toBeNull();
    expect(settingsDoEmbed("x")).toBeNull();
    expect(settingsDoEmbed({ settings: "não" })).toBeNull();
    expect(settingsDoEmbed({ settings: [1] })).toBeNull();
  });
});

describe("escopoDoCampo (issue #2791)", () => {
  it("ABSENCE means negocio: existing definitions keep behavior", () => {
    expect(fieldScope({})).toBe("negocio");
    expect(fieldScope({ escopo: undefined })).toBe("negocio");
  });

  it("reads both declared values", () => {
    expect(fieldScope({ escopo: "negocio" })).toBe("negocio");
    expect(fieldScope({ escopo: "contato" })).toBe("contato");
  });
});

describe("camposPorEscopo (issue #2791)", () => {
  const settings = {
    fields: [
      { key: "cor_favorita", label: "Cor favorita", type: "text", escopo: "contato" },
      { key: "prazo", label: "Deadline", type: "date", escopo: "negocio" },
      { key: "endereco", label: "Address", type: "text" },
    ],
  };
  const fields = pipelineFields(settings);

  it("contato scope selects fields shown in contact record", () => {
    expect(fieldsByScope(fields, "contato").map((c) => c.key)).toEqual(["cor_favorita"]);
  });

  it("negocio scope includes deal fields and legacy unscoped fields", () => {
    expect(fieldsByScope(fields, "negocio").map((c) => c.key)).toEqual(["prazo", "endereco"]);
  });

  it("splits list without losing or duplicating fields", () => {
    const contact = fieldsByScope(fields, "contato").length;
    const deal = fieldsByScope(fields, "negocio").length;
    expect(contact + deal).toBe(fields.length);
  });
});

describe("customFieldSchema: scope (issue #2791)", () => {
  it("accepts both values and absence", () => {
    expect(customFieldSchema.safeParse({ key: "k", label: "K", type: "text" }).success).toBe(true);
    expect(
      customFieldSchema.safeParse({ key: "k", label: "K", type: "text", escopo: "contato" }).success,
    ).toBe(true);
    expect(
      customFieldSchema.safeParse({ key: "k", label: "K", type: "text", escopo: "negocio" }).success,
    ).toBe(true);
  });

  it("rejects scope other than the two declared values", () => {
    expect(
      customFieldSchema.safeParse({ key: "k", label: "K", type: "text", escopo: "empresa" }).success,
    ).toBe(false);
  });
});

describe("camposDeDataDoNegocio: fields usable by date trigger (found proving #2852)", () => {
  const settings = {
    fields: [
      { key: "nascimento", label: "Nascimento", type: "date", escopo: "contato" },
      { key: "entrega", label: "Entrega", type: "date", escopo: "negocio" },
      { key: "casamento", label: "Casamento", type: "date" },
      { key: "endereco", label: "Address", type: "text" },
    ],
  };

  it("offers only DEAL dates, explicit or unscoped: contact fields excluded", () => {
    expect(dealDateFields(settings).map((c) => c.key)).toEqual(["entrega", "casamento"]);
  });

  it("campoEhDoContato: server rejection recognizes only explicitly contact-scoped keys", () => {
    expect(isContactField(settings, "nascimento")).toBe(true);
    expect(isContactField(settings, "entrega")).toBe(false);
    expect(isContactField(settings, "casamento")).toBe(false);

    expect(isContactField(settings, "nao_declarada")).toBe(false);
    expect(isContactField(null, "nascimento")).toBe(false);
  });
});
