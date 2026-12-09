import { describe, expect, it } from "vitest";

import { sampleCadence, defaultConfig } from "./exemplos";
import {
  cadenceConfigSchema,
  createCadenceSchema,
  editCadenceSchema,
  enrollLeadSchema,
  changeCadenceStatusSchema,
  stepSchema,
} from "./schemas";

describe("passoSchema", () => {
  it("accepts every step type, including branches with children", () => {
    const example = sampleCadence();
    for (const step of example.passos) {
      expect(stepSchema.safeParse(step).success).toBe(true);
    }
  });

  it("rejects steps without the `tipo` discriminant", () => {
    expect(stepSchema.safeParse({ id: "x", assunto: "a", corpo: "b" }).success).toBe(false);
  });

  it("rejects branches containing an invalid step on the yes side", () => {
    const branchWithChildInvalid = {
      id: "r1",
      tipo: "ramo",
      condicao: { tipo: "abriu", vezes: 1, dentroDeDias: 3 },
      sim: [{ id: "e1", tipo: "email" }],
      nao: [],
    };
    expect(stepSchema.safeParse(branchWithChildInvalid).success).toBe(false);
  });
});

describe("configuracaoDaCadenciaSchema", () => {
  it("accepts default configuration", () => {
    expect(cadenceConfigSchema.safeParse(defaultConfig()).success).toBe(true);
  });

  it("rejects times outside HH:MM format", () => {
    const invalid = { ...defaultConfig(), janela: { ...defaultConfig().janela, inicio: "8h" } };
    expect(cadenceConfigSchema.safeParse(invalid).success).toBe(false);
  });
});

describe("criarCadenciaSchema", () => {
  it("rejects empty names", () => {
    expect(createCadenceSchema.safeParse({ name: "" }).success).toBe(false);
  });

  it("accepts optional name and tag", () => {
    expect(createCadenceSchema.safeParse({ name: "Papel e celulose" }).success).toBe(true);
  });
});

describe("editarCadenciaSchema", () => {
  it("rejects empty bodies with nothing to update", () => {
    expect(editCadenceSchema.safeParse({}).success).toBe(false);
  });

  it("accepts name-only updates", () => {
    expect(editCadenceSchema.safeParse({ name: "New name" }).success).toBe(true);
  });
});

describe("mudarStatusDaCadenciaSchema", () => {
  it("rejects statuses outside the vocabulary", () => {
    expect(changeCadenceStatusSchema.safeParse({ status: "arquivada" }).success).toBe(false);
  });
});

describe("inscreverLeadSchema", () => {
  it("requires UUID-format lead_id", () => {
    expect(enrollLeadSchema.safeParse({ lead_id: "não-é-uuid" }).success).toBe(false);
    expect(enrollLeadSchema.safeParse({ lead_id: "3fa85f64-5717-4562-b3fc-2c963f66afa6" }).success).toBe(true);
  });
});
