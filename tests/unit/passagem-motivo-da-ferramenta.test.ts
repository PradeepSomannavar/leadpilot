import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/customer-service/fronteira-server", () => ({ guardServiceEffect: vi.fn(async () => {}) }));
vi.mock("@/lib/escalation/disponibilidade", () => ({
  customerServiceExpectation: vi.fn(async () => ({ frase: "A equipe dará continuidade." })),
}));
vi.mock("@/lib/leads/agent-activity", () => ({ emitAgentActivityForContact: vi.fn(async () => true) }));
vi.mock("@/lib/agent-engine/cron/scheduler", () => ({ cancelPendingCronsForLead: vi.fn(async () => {}) }));

import { applyRequestHumanHandoff } from "@/lib/agent-engine/agent/human-handoff";
import { cancelPendingCronsForLead } from "@/lib/agent-engine/cron/scheduler";
import { FRASE_DO_MOTIVO } from "@/lib/escalation/passagem";

const ids = { tenantId: "org-teste", leadId: "contato-teste", conversationId: "conversa-teste" };
const queries: Array<{ sql: string; params: readonly unknown[] }> = [];
const db = {
  query: vi.fn(async (sql: string, params: readonly unknown[] = []) => {
    queries.push({ sql, params });
    return { rows: [], rowCount: 0 };
  }),
};
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log };

async function pass(payload: unknown) {
  return applyRequestHumanHandoff(
    db as never,
    ids,
    {
      conversationSummary: "Pedido para finalização pela equipe.",
      contextoDoTurno: { checkpoint: null, pendentesDoCliente: ["Pode concluir o agendamento."] },
      avisoAoLead: { avisado: true },
      log: log as never,
    },
    payload,
  );
}

function query(pattern: RegExp) {
  const result = queries.find(({ sql }) => pattern.test(sql));
  expect(result, `consulta esperada: ${pattern}`).toBeDefined();
  return result!;
}

describe("the reason for the passage triggered by the tool", () => {
  beforeEach(() => {
    queries.length = 0;
    vi.clearAllMocks();
  });

  it("critical stage reaches registration, briefing and Central without inventing an attendant request", async () => {
    const result = await pass({
      motivo_codigo: "critical_stage",
      por_que: "Os dados foram coletados, falta a equipe conferir disponibilidade e finalizar.",
      cliente_quer: "Concluir o agendamento",
    });
    expect(result).toMatchObject({ ok: true, status: "handoff_solicitado" });


    const handoff = query(/insert into passagens_de_atendimento/).params;
    expect(handoff.slice(0, 7)).toEqual([
      ids.tenantId, ids.leadId, ids.conversationId, null, "engine", "ferramenta_do_modelo", "critical_stage",
    ]);
    expect(handoff[8]).toContain(`Why the AI handed it over: ${FRASE_DO_MOTIVO.critical_stage}`);
    expect(handoff[8]).toContain("Concluir o agendamento");
    expect(handoff[8]).not.toContain(FRASE_DO_MOTIVO.requested_human);
    const central = query(/insert into agent_inbox_items/).params;
    expect(central[2]).toContain(FRASE_DO_MOTIVO.critical_stage);
    expect(central[2]).not.toContain("Concluir o agendamento");
    expect(central[2]).not.toContain(FRASE_DO_MOTIVO.requested_human);


    expect(query(/update contacts set force_human/).params).toEqual([ids.tenantId, ids.leadId]);
    const conversation = query(/update conversations/).params;
    expect(conversation.slice(0, 3)).toEqual([ids.tenantId, ids.conversationId, "infinity"]);
    expect(conversation[5]).toBe("{}");
    expect(cancelPendingCronsForLead).toHaveBeenCalledWith(db, ids.tenantId, ids.leadId);
    expect(log.info).toHaveBeenCalledWith(expect.any(String), {
      motivo_codigo: "critical_stage", origem: "ferramenta_do_modelo",
    });
  });

  it.each([
    { payload: {}, motivo: "low_confidence", texto: "low_confidence" },
    { payload: { reason: "Texto do chamador antigo" }, motivo: "low_confidence", texto: "Texto do chamador antigo" },
    { payload: { por_que: "Pedido explícito", reason: "Sinônimo antigo" }, motivo: "low_confidence", texto: "Pedido explícito" },
    { payload: { motivo_codigo: "requested_human", por_que: "Quero falar com alguém" }, motivo: "requested_human", texto: "Quero falar com alguém" },
    { payload: { motivo_codigo: "critical_stage" }, motivo: "critical_stage", texto: "critical_stage" },
    { payload: { motivo_codigo: "critical_stage", reason: "Conclusão pela equipe" }, motivo: "critical_stage", texto: "Conclusão pela equipe" },
  ])("preserves the contract for $payload", async ({ payload, motivo: reason, texto: text }) => {
    expect((await pass(payload)).ok).toBe(true);
    expect(query(/insert into passagens_de_atendimento/).params[6]).toBe(reason);
    expect(query(/update conversations/).params[3]).toBe(text);
  });

  it.each(["inventado", "orcamento_de_ia", "suspected_optout", "caso_escalado", "verificacao_manual", "__proto__", "", null, 1])(
    "refuses invalid or reserved reason %j before wrapper effects",
    async (reason_code) => {
      expect(await pass({ motivo_codigo: reason_code })).toMatchObject({ ok: false, error: { code: "invalid_payload" } });
      expect(db.query).not.toHaveBeenCalled();
      expect(cancelPendingCronsForLead).not.toHaveBeenCalled();
    },
  );

  it("does not accept forged IDs along with a valid reason", async () => {
    expect(await pass({ motivo_codigo: "critical_stage", tenantId: "outra-org" })).toMatchObject({
      ok: false, error: { code: "invalid_payload" },
    });
    expect(db.query).not.toHaveBeenCalled();
  });

  it("maintains prototype pollution refusal", async () => {
    const payload: unknown = JSON.parse('{"motivo_codigo":"critical_stage","__proto__":{"tenantId":"outra-org"}}');
    expect(await pass(payload)).toMatchObject({ ok: false, error: { code: "invalid_payload" } });
    expect(db.query).not.toHaveBeenCalled();
  });
});
