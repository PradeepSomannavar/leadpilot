import { describe, expect, it, vi } from "vitest";

import {
  requiredFieldsRejection,
  winReasonRejection,
  pipelineSettings,
  validateRequiredFields,
} from "./campos-exigidos";

const STAGE_PROPOSAL = "55555555-5555-4555-8555-555555555555";
const STAGE_OTHER = "66666666-6666-4666-8666-666666666666";

function settingsOfField(rule: Record<string, unknown>): unknown {
  return {
    fields: [
      { key: "concorrente", label: "Concorrente", type: "text", ...rule },
    ],
  };
}

describe("validaCamposExigidos — pipeline requirements", () => {
  it("pipeline WITHOUT obrigatorio_em requires nothing at any destination (criterion 3)", () => {
    const lead = { custom_fields: {} };


    const settings = {
      fields: [
        { key: "concorrente", label: "Concorrente", type: "text", required: true },
      ],
    };

    for (const destination of [
      { stageId: STAGE_PROPOSAL },
      { stageId: STAGE_PROPOSAL, desfecho: "won" as const },
      { stageId: STAGE_PROPOSAL, desfecho: "lost" as const },
    ]) {
      expect(validateRequiredFields({ lead, settingsDoFunil: settings, destino: destination }).faltando).toEqual(
        [],
      );
    }
  });

  it("requires field at declared stage and returns key, label and type for screen", () => {
    const settings = settingsOfField({ obrigatorio_em: { etapas: [STAGE_PROPOSAL] } });

    const missing = validateRequiredFields({
      lead: { custom_fields: {} },
      settingsDoFunil: settings,
      destino: { stageId: STAGE_PROPOSAL },
    });
    expect(missing.faltando).toEqual([
      { chave: "concorrente", rotulo: "Concorrente", tipo: "text" },
    ]);


    const other = validateRequiredFields({
      lead: { custom_fields: {} },
      settingsDoFunil: settings,
      destino: { stageId: STAGE_OTHER },
    });
    expect(other.faltando).toEqual([]);
  });

  it("filled value passes from lead OR write overlay (dialog)", () => {
    const settings = settingsOfField({ obrigatorio_em: { etapas: [STAGE_PROPOSAL] } });
    const destination = { stageId: STAGE_PROPOSAL };

    expect(
      validateRequiredFields({
        lead: { custom_fields: { concorrente: "ACME" } },
        settingsDoFunil: settings,
        destino: destination,
      }).faltando,
    ).toEqual([]);

    expect(
      validateRequiredFields({
        lead: { custom_fields: {} },
        settingsDoFunil: settings,
        destino: destination,
        customFieldsPropostos: { concorrente: "ACME" },
      }).faltando,
    ).toEqual([]);
  });

  it("ao_perder only blocks closing as lost: ordinary movement passes", () => {
    const settings = settingsOfField({ obrigatorio_em: { ao_perder: true } });
    const lead = { custom_fields: {} };


    expect(
      validateRequiredFields({ lead, settingsDoFunil: settings, destino: { stageId: STAGE_OTHER } })
        .faltando,
    ).toEqual([]);


    expect(
      validateRequiredFields({
        lead,
        settingsDoFunil: settings,
        destino: { stageId: STAGE_OTHER, desfecho: "lost" },
      }).faltando,
    ).toEqual([{ chave: "concorrente", rotulo: "Concorrente", tipo: "text" }]);


    expect(
      validateRequiredFields({
        lead,
        settingsDoFunil: settings,
        destino: { stageId: STAGE_OTHER, desfecho: "won" },
      }).faltando,
    ).toEqual([]);
  });

  it("ao_ganhar blocks closing as won; present value satisfies requirement", () => {
    const settings = settingsOfField({ obrigatorio_em: { ao_ganhar: true } });

    expect(
      validateRequiredFields({
        lead: { custom_fields: {} },
        settingsDoFunil: settings,
        destino: { stageId: STAGE_OTHER, desfecho: "won" },
      }).faltando,
    ).toHaveLength(1);

    expect(
      validateRequiredFields({
        lead: { custom_fields: { concorrente: "ACME" } },
        settingsDoFunil: settings,
        destino: { stageId: STAGE_OTHER, desfecho: "won" },
      }).faltando,
    ).toEqual([]);
  });

  it("false and 0 are ANSWERS; blank string and empty array are absent", () => {
    const settings = {
      fields: [
        { key: "aceita", label: "Aceita proposta", type: "boolean", obrigatorio_em: { ao_ganhar: true } },
        { key: "parcelas", label: "Installments", type: "number", obrigatorio_em: { ao_ganhar: true } },
        { key: "anexos", label: "Anexos", type: "multiselect", obrigatorio_em: { ao_ganhar: true } },
        { key: "obs", label: "Note", type: "textarea", obrigatorio_em: { ao_ganhar: true } },
      ],
    };
    const destination = { stageId: STAGE_OTHER, desfecho: "won" as const };



    expect(
      validateRequiredFields({
        lead: { custom_fields: { aceita: false, parcelas: 0, anexos: ["a"], obs: "ok" } },
        settingsDoFunil: settings,
        destino: destination,
      }).faltando,
    ).toEqual([]);


    const missing = validateRequiredFields({
      lead: { custom_fields: { aceita: false, parcelas: 0, anexos: [], obs: "   " } },
      settingsDoFunil: settings,
      destino: destination,
    }).faltando;
    expect(missing.map((c) => c.chave)).toEqual(["anexos", "obs"]);
  });

  it("required missing win reason appears as missing `won_reason` under SAME contract", () => {
    const lead = { custom_fields: {} };
    const destination = { stageId: STAGE_OTHER, desfecho: "won" as const };


    expect(
      validateRequiredFields({ lead, settingsDoFunil: {}, destino: destination }).faltando,
    ).toEqual([]);


    const missing = validateRequiredFields({
      lead,
      settingsDoFunil: { won_reason_required: true },
      destino: destination,
    }).faltando;
    expect(missing).toEqual([{ chave: "won_reason", rotulo: "Win reason" }]);


    expect(
      validateRequiredFields({
        lead,
        settingsDoFunil: { won_reason_required: true },
        destino: destination,
        motivoDeGanho: "Renovação anual",
      }).faltando,
    ).toEqual([]);


    expect(
      validateRequiredFields({
        lead: { custom_fields: {}, won_reason: "Renovação anual" },
        settingsDoFunil: { won_reason_required: true },
        destino: destination,
      }).faltando,
    ).toEqual([]);


    expect(
      validateRequiredFields({
        lead,
        settingsDoFunil: { won_reason_required: true },
        destino: { stageId: STAGE_OTHER, desfecho: "lost" },
      }).faltando,
    ).toEqual([]);
  });

  it("conditionally HIDDEN field is not required: hiding does not block (#2728)", () => {
    const settings = {
      fields: [
        { key: "tipo_servico", label: "Tipo de serviço", type: "select" },
        {
          key: "outro_servico",
          label: "Outro serviço (qual?)",
          type: "text",
          obrigatorio_em: { etapas: [STAGE_PROPOSAL] },
          mostrar_quando: { campo: "tipo_servico", contem: "Other" },
        },
      ],
    };
    const destination = { stageId: STAGE_PROPOSAL };

    expect(
      validateRequiredFields({
        lead: { custom_fields: { tipo_servico: "Limpeza" } },
        settingsDoFunil: settings,
        destino: destination,
      }).faltando,
    ).toEqual([]);


    expect(
      validateRequiredFields({
        lead: { custom_fields: { tipo_servico: "Other" } },
        settingsDoFunil: settings,
        destino: destination,
      }).faltando.map((c) => c.chave),
    ).toEqual(["outro_servico"]);
  });

  it("condition referencing DELETED field is unreadable: field visible and required (#2728)", () => {
    const settings = {
      fields: [
        {
          key: "outro_servico",
          label: "Outro serviço (qual?)",
          type: "text",
          obrigatorio_em: { ao_ganhar: true },
          mostrar_quando: { campo: "campo_que_foi_apagado", igual: "Other" },
        },
      ],
    };



    expect(
      validateRequiredFields({
        lead: { custom_fields: {} },
        settingsDoFunil: settings,
        destino: { stageId: STAGE_PROPOSAL, desfecho: "won" },
      }).faltando.map((c) => c.chave),
    ).toEqual(["outro_servico"]);
  });

  it("A↔B cycle is unreadable: both fields visible and required (#2728)", () => {
    const settings = {
      fields: [
        {
          key: "a",
          label: "A",
          type: "text",
          obrigatorio_em: { etapas: [STAGE_PROPOSAL] },
          mostrar_quando: { campo: "b", igual: "sim" },
        },
        {
          key: "b",
          label: "B",
          type: "text",
          obrigatorio_em: { etapas: [STAGE_PROPOSAL] },
          mostrar_quando: { campo: "a", igual: "sim" },
        },
      ],
    };

    expect(
      validateRequiredFields({
        lead: { custom_fields: {} },
        settingsDoFunil: settings,
        destino: { stageId: STAGE_PROPOSAL },
      }).faltando.map((c) => c.chave),
    ).toEqual(["a", "b"]);
  });
});

describe("recusaDeCamposObrigatorios — rejection message", () => {
  it("names labels in field order and includes new code", () => {
    const rejection = requiredFieldsRejection(
      [
        { chave: "concorrente", rotulo: "Concorrente" },
        { chave: "data_prevista", rotulo: "Data prevista" },
      ],
      "en",
    );
    expect(rejection.codigo).toBe("required_fields_missing");
    expect(rejection.mensagem).toContain("Concorrente, Data prevista");
  });
});

describe("recusaDeMotivoDoGanho — pipeline list", () => {
  it("without registered list, reason is free text: nothing to reject", () => {
    expect(
      winReasonRejection({ motivo: "Qualquer coisa", settingsDoFunil: {}, idioma: "en" }),
    ).toBeNull();
    expect(
      winReasonRejection({ motivo: null, settingsDoFunil: { won_reasons: ["X"] } }),
    ).toBeNull();
  });

  it("with list, listed reasons pass and others produce won_reason_invalid", () => {
    const settings = { won_reasons: ["Expansão de contrato", "Renovação"] };

    expect(
      winReasonRejection({ motivo: "Renovação", settingsDoFunil: settings, idioma: "en" }),
    ).toBeNull();

    const rejection = winReasonRejection({
      motivo: "Mentira comercial",
      settingsDoFunil: settings,
      idioma: "en",
    });
    expect(rejection).toMatchObject({ codigo: "won_reason_invalid" });
    expect(rejection?.mensagem).toContain("This win reason isn't on the pipeline's list.");
  });
});

describe("settingsDoFunil — documented fail-open", () => {
  it("reads settings when pipeline responds", async () => {
    const supabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: { settings: { won_reason_required: true } }, error: null }),
          }),
        }),
      }),
    } as never;

    await expect(pipelineSettings(supabase, "33333333-3333-4333-8333-333333333333")).resolves.toEqual({
      won_reason_required: true,
    });
  });

  it("query error, exception or missing pipeline returns null: nothing required", async () => {
    const withError = {
      from: () => ({
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { message: "boom" } }) }) }),
      }),
    } as never;
    await expect(pipelineSettings(withError, "33333333-3333-4333-8333-333333333333")).resolves.toBeNull();


    const thatRequires = { from: () => { throw new Error("tabela inesperada"); } } as never;
    await expect(pipelineSettings(thatRequires, "33333333-3333-4333-8333-333333333333")).resolves.toBeNull();


    await expect(pipelineSettings({} as never, null)).resolves.toBeNull();
    void vi;
  });
});

describe("contact-scoped field is outside deal requirements (issue #2791)", () => {
  it("contact field with obrigatorio_em does NOT block deal movement", () => {
    const settings = {
      fields: [
        {
          key: "cor_favorita",
          label: "Cor favorita",
          type: "text",
          escopo: "contato",
          obrigatorio_em: { etapas: [STAGE_PROPOSAL] },
        },
      ],
    };
    expect(
      validateRequiredFields({
        lead: { custom_fields: {} },
        settingsDoFunil: settings,
        destino: { stageId: STAGE_PROPOSAL },
      }).faltando,
    ).toEqual([]);
  });

  it("SAME field scoped as deal blocks again: control", () => {
    const settings = {
      fields: [
        {
          key: "concorrente",
          label: "Concorrente",
          type: "text",
          escopo: "negocio",
          obrigatorio_em: { etapas: [STAGE_PROPOSAL] },
        },
      ],
    };
    expect(
      validateRequiredFields({
        lead: { custom_fields: {} },
        settingsDoFunil: settings,
        destino: { stageId: STAGE_PROPOSAL },
      }).faltando.map((c) => c.chave),
    ).toEqual(["concorrente"]);
  });
});
