// @vitest-environment node
//
// O RÓTULO DA RECUSA TEM DE DIZER O QUE FALHOU (#2297, caminho 4) ─────────────
//
// `erro_ao_criar_lead` prometia "confira se o funil e a etapa da fonte ainda
// existem" para TODA recusa de `createLeadHandler` — e essa promessa só é
// verdadeira para os códigos que são sobre funil ou etapa. Uma recusa da régua
// de campos obrigatórios (ou uma falha interna) mostrava a frase errada na tela
// "Leads recebidos", que é onde quem depura a fonte procura por que nada entrou.
//
// A isenção da rota (`exigirCamposDaEtapa: false`, decisão do #2295) não é
// tocada aqui: isto é vocabulário do RÓTULO, não da régua.
//
// Sabotagem esperada: voltar `motivoDaRecusaDaCriacao` para um
// `return "erro_ao_criar_lead"` deixa os três primeiros casos vermelhos.

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { ApiError } from "@/lib/api/types";

import { MOTIVO_DA_RECUSA_LABEL, motivoDaRecusaDaCriacao, type MotivoDaRecusa } from "./captacao";

const api = (status: number, code: string) => new ApiError(status, code, undefined, "req-1", code);

describe("Creation rejection reason (#2297, path 4)", () => {
  it("Rule rejection becomes recusa_da_regra with rule-specific, not pipeline-specific labels", () => {
    expect(motivoDaRecusaDaCriacao(api(422, "required_fields_missing"))).toBe("recusa_da_regra");
  });

  it("Missing pipeline/stage remains erro_ao_criar_lead with the original correct label", () => {
    expect(motivoDaRecusaDaCriacao(api(404, "not_found"))).toBe("erro_ao_criar_lead");
    expect(motivoDaRecusaDaCriacao(api(422, "stage_pipeline_mismatch"))).toBe("erro_ao_criar_lead");
  });

  it("Every OTHER rejection becomes erro_inesperado instead of a misleading label", () => {
    expect(motivoDaRecusaDaCriacao(api(500, "internal_error"))).toBe("erro_inesperado");
    expect(motivoDaRecusaDaCriacao(new Error("rede caiu"))).toBe("erro_inesperado");
    expect(motivoDaRecusaDaCriacao(undefined)).toBe("erro_inesperado");
  });

  it("Reason vocabulary exactly matches labels; unlabeled reasons and orphan labels fail", () => {
    expect(Object.keys(MOTIVO_DA_RECUSA_LABEL).sort()).toEqual(
      [
        "assinatura_indecifravel",
        "assinatura_invalida",
        "campo_numerico_invalido",
        "erro_ao_criar_lead",
        "erro_inesperado",
        "lead_ads_busca_falhou",
        "lead_ads_fonte_pausada",
        "lead_ads_sem_respostas",
        "recusa_da_regra",
        "sem_campo_mapeavel",
      ].sort(),
    );
    for (const reason of Object.keys(MOTIVO_DA_RECUSA_LABEL) as MotivoDaRecusa[]) {
      expect(MOTIVO_DA_RECUSA_LABEL[reason].trim().length).toBeGreaterThan(10);
    }
  });

  it("New labels state the cause without repeating pipeline/stage wording", () => {
    expect(MOTIVO_DA_RECUSA_LABEL.recusa_da_regra).toContain("The data arrived, but the required-fields rule rejected the deal:");
    expect(MOTIVO_DA_RECUSA_LABEL.erro_inesperado).toContain("The data arrived, but creating the deal failed for another reason — it's not the source's pipeline or stage.");
    expect(MOTIVO_DA_RECUSA_LABEL.erro_ao_criar_lead).toContain("source's pipeline and stage");
  });

});
