import { describe, expect, it } from "vitest";

import { readPlansFromSettings } from "./plano";

const PLAN = "plano-proposta-enviada";
const OTHER = "77777777-0000-4000-8000-000000000007";

const PLAN_3_STEPS = {
  id: PLAN,
  nome: "Sent proposal",
  descricao: "Sequência de retorno da proposta comercial",
  passos: [
    {
      ordem: 1,
      titulo: "Agradecer a proposta de {{lead.title}}",
      vence_em_dias: 0,
      prioridade: "high",
      atribuir_a: "dono_do_lead",
    },
    {
      ordem: 2,
      titulo: "Ligar para conferir o recebimento",
      vence_em_dias: 2,
      prioridade: "medium",
      atribuir_a: "dono_do_lead",
    },
    {
      ordem: 3,
      titulo: "Enviar o caso de sucesso",
      vence_em_dias: 5,
      prioridade: "low",
      atribuir_a: { usuario_id: OTHER },
    },
  ],
};

describe("Read plans from settings", () => {
  it("Reads organizations.settings.task_plans and ignores malformed entries", () => {
    const plans = readPlansFromSettings({
      task_plans: [
        PLAN_3_STEPS,
        { nome: "Sem id", passos: [] },
        "não é um plano",
        { id: "ok", nome: "Simples", passos: [{ titulo: "Único", vence_em_dias: 1 }] },
      ],
    });

    expect(plans.map((p) => p.id)).toEqual([PLAN, "ok"]);
    expect(plans[0]?.passos.map((p) => p.ordem)).toEqual([1, 2, 3]);
    expect(plans[1]?.passos[0]).toMatchObject({ ordem: 1, prioridade: "medium" });
  });

  it("Missing or invalid settings return an empty list without throwing", () => {
    expect(readPlansFromSettings(undefined)).toEqual([]);
    expect(readPlansFromSettings({ task_plans: "lixo" })).toEqual([]);
    expect(readPlansFromSettings(null)).toEqual([]);
  });
});
