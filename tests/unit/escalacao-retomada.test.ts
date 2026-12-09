import { describe, expect, it, vi } from "vitest";

import { returnCustomerServiceToAgent, type OrigemDaRetomada } from "@/lib/escalation/retomada";
import type { Actor } from "@/lib/api/handlers/types";

vi.mock("@/lib/audit", () => ({ audit: vi.fn().mockResolvedValue(undefined) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const CONV = "44444444-4444-4444-8444-444444444444";
const CONTACT = "55555555-5555-4555-8555-555555555555";
const DEAL = "66666666-6666-4666-8666-666666666666";
const ATTENDANT = "11111111-1111-4111-8111-111111111111";
const CALLED = "33333333-3333-4333-8333-333333333333";

const USER: Actor = { type: "user", id: ATTENDANT, role: "manager" };

interface Write {
  tabela: string;
  valores: Record<string, unknown>;
}

interface Capture {
  updates: Write[];
  inserts: Write[];
  rpc: Array<{ fn: string; args: Record<string, unknown> }>;
}

interface ScenarioDatabase {

  conversa: Record<string, unknown> | null;
  contato?: Record<string, unknown> | null;

  erroAoLerContato?: { message: string } | null;

  updateDaConversaCasa?: boolean;
  chamados?: Array<Record<string, unknown>>;
  eventosDeChamado?: Array<Record<string, unknown>>;
  notas?: Array<Record<string, unknown>>;
  checkpointAnterior?: Record<string, unknown> | null;
  negocios?: Array<Record<string, unknown>>;
  erroDoEmitEvent?: { message: string } | null;

  erroAoLimparForceHuman?: { message: string } | null;
  marcaNaEscrita?: boolean;
}

function doSupabase(scenario: ScenarioDatabase, cap: Capture) {
  const from = (table: string) => {
    let isUpdate = false;
    const filters: Array<[string, unknown]> = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = {
      select: () => chain,
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        return chain;
      },
      is: () => chain,
      in: () => chain,
      order: () => chain,
      limit: () => chain,
      update: (values: Record<string, unknown>) => {
        isUpdate = true;
        cap.updates.push({ tabela: table, valores: values });
        return chain;
      },
      insert: (values: Record<string, unknown>) => {
        cap.inserts.push({ tabela: table, valores: values });
        return Promise.resolve({ data: null, error: null });
      },
      maybeSingle: () => {
        if (isUpdate && table === "contacts") {
          if (scenario.erroAoLimparForceHuman) {
            return Promise.resolve({ data: null, error: scenario.erroAoLimparForceHuman });
          }
          const conditioning = filters.some(([c, v]) => c === "ai_opt_out" && v === false);
          const home = !(conditioning && scenario.marcaNaEscrita === true);
          return Promise.resolve({ data: home ? { id: CONTACT } : null, error: null });
        }
        if (isUpdate) {
          const home = scenario.updateDaConversaCasa ?? true;
          return Promise.resolve({ data: home ? { id: CONV } : null, error: null });
        }
        if (table === "conversations") {
          return Promise.resolve({ data: scenario.conversa, error: null });
        }
        if (table === "contacts") {
          return Promise.resolve({
            data: scenario.contato ?? null,
            error: scenario.erroAoLerContato ?? null,
          });
        }
        if (table === "lead_checkpoints") {
          return Promise.resolve({ data: scenario.checkpointAnterior ?? null, error: null });
        }
        if (table === "crm_pipelines") {
          return Promise.resolve({ data: { id: "pipe-1" }, error: null });
        }
        return Promise.resolve({ data: null, error: null });
      },
      then: (response: (v: unknown) => unknown) => {
        const lists: Record<string, unknown[]> = {
          agent_cases: scenario.chamados ?? [],
          agent_case_events: scenario.eventosDeChamado ?? [],
          conversation_notes: scenario.notas ?? [],
          crm_leads: scenario.negocios ?? [],
        };
        return Promise.resolve({ data: lists[table] ?? [], error: null }).then(response);
      },
    };
    return chain;
  };

  return {
    from,
    rpc: (fn: string, args: Record<string, unknown>) => {
      cap.rpc.push({ fn, args });
      if (fn === "emit_event") {
        return Promise.resolve({ data: null, error: scenario.erroDoEmitEvent ?? null });
      }
      return Promise.resolve({ data: [{ id: CONV }], error: null });
    },
  };
}

function conversationPastHuman(over: Record<string, unknown> = {}) {
  return {
    id: CONV,
    contact_id: CONTACT,
    status: "claimed",
    assigned_to_user_id: ATTENDANT,
    assignee_kind: "user",
    bot_silenced_until: "infinity",
    ...over,
  };
}

const DEAL_OPEN = {
  id: DEAL,
  organization_id: ORG,
  pipeline_id: "pipe-1",
  status: "open",
  last_activity_at: "2026-08-01T10:00:00Z",
  created_at: "2026-07-30T10:00:00Z",
};

const DECISION_HUMAN = {
  case_id: CALLED,
  human_action: "resolved",
  body: "Aprovei 15% de desconto, prazo de entrega segue 5 dias.",
  created_at: "2026-08-04T12:00:00Z",
};

function scenarioWithServiceHuman(over: Partial<ScenarioDatabase> = {}): ScenarioDatabase {
  return {
    conversa: conversationPastHuman(),
    chamados: [
      {
        id: CALLED,
        title: "Desconto acima da alçada",
        status: "resolved",
        opened_at: "2026-08-04T11:00:00Z",
        closed_at: "2026-08-04T12:00:00Z",
      },
    ],
    eventosDeChamado: [DECISION_HUMAN],
    notas: [],
    negocios: [DEAL_OPEN],
    ...over,
  };
}

function newCapture(): Capture {
  return { updates: [], inserts: [], rpc: [] };
}

async function resume(
  scenario: ScenarioDatabase,
  cap: Capture,
  actor: Actor = USER,
  origin?: OrigemDaRetomada,
) {
  return returnCustomerServiceToAgent(
    {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      supabase: doSupabase(scenario, cap) as any,
      organizationId: ORG,
      actor,
      requestId: "req-1",
    },
    { conversationId: CONV, origem: origin },
  );
}

describe("return service to the agent", () => {
  it("cleans force_human from contact — the lock that no one released", async () => {
    const cap = newCapture();
    const response = await resume(scenarioWithServiceHuman(), cap);

    expect(response.ok).toBe(true);
    const inContact = cap.updates.filter((u) => u.tabela === "contacts");
    expect(
      inContact,
      "sem esta escrita o agente continua morto nos três guards (worker nativo, harness e before-send)",
    ).toContainEqual({ tabela: "contacts", valores: { force_human: false } });
    expect(inContact).toContainEqual(
      expect.objectContaining({
        tabela: "contacts",
        valores: expect.objectContaining({ ai_authorized_reason: "retomada_manual" }),
      }),
    );
  });

  it("returns the command of the conversation: silence disappears, passing mark disappears, owner becomes the AI", async () => {
    const cap = newCapture();
    await resume(scenarioWithServiceHuman(), cap);

    const inConversation = cap.updates.find((u) => u.tabela === "conversations");
    expect(inConversation?.valores).toMatchObject({
      bot_silenced_until: null,
      last_handoff_at: null,
      last_handoff_reason: null,
      assignee_kind: "ai",
      status: "ai_handling",
    });
  });

  it("release the human owner according to the rule that already exists, instead of writing the column by hand", async () => {
    const cap = newCapture();
    await resume(scenarioWithServiceHuman(), cap);

    expect(cap.rpc.filter((r) => r.fn === "fn_conversation_assign")).toEqual([
      {
        fn: "fn_conversation_assign",
        args: {
          p_organization_id: ORG,
          p_conversation_id: CONV,
          p_to_user_id: null,
          p_reason: "release",
          p_expected_assignee: null,
          p_enforce_expected: false,
        },
      },
    ]);


    const inConversation = cap.updates.find((u) => u.tabela === "conversations");
    expect(Object.keys(inConversation?.valores ?? {})).not.toContain("assigned_to_user_id");
  });

  it("conversation without human owner does not generate useless release", async () => {
    const cap = newCapture();
    await resume(
      scenarioWithServiceHuman({
        conversa: conversationPastHuman({ assigned_to_user_id: null, assignee_kind: null }),
      }),
      cap,
    );
    expect(cap.rpc.filter((r) => r.fn === "fn_conversation_assign")).toEqual([]);
  });

  it("records what the person decided at the checkpoint — that's where the next turn reads it from", async () => {
    const cap = newCapture();
    const response = await resume(
      scenarioWithServiceHuman({
        checkpointAnterior: {
          commitments: ["enviar proposta"],
          objections: ["achou caro"],
          next_action: "reenviar orçamento",
          rolling_summary: "Cliente pediu orçamento de 200 unidades.",
        },
      }),
      cap,
    );

    expect(response.ok).toBe(true);
    const checkpoint = cap.inserts.find((i) => i.tabela === "lead_checkpoints");
    expect(checkpoint, "sem checkpoint o agente volta cego").toBeDefined();

    const summary = String(checkpoint!.valores.rolling_summary);


    expect(summary).toContain("Cliente pediu orçamento de 200 unidades.");

    expect(summary).toContain("Aprovei 15% de desconto");
    expect(summary).toContain("Desconto acima da alçada");
    expect(checkpoint!.valores.commitments).toEqual(["enviar proposta"]);
  });

  it("order made to the customer becomes the agent's next action", async () => {
    const cap = newCapture();
    await resume(
      scenarioWithServiceHuman({
        eventosDeChamado: [
          { ...DECISION_HUMAN, human_action: "need_lead_info", body: "Confirmar o CNPJ da empresa." },
        ],
      }),
      cap,
    );
    const checkpoint = cap.inserts.find((i) => i.tabela === "lead_checkpoints");
    expect(checkpoint!.valores.next_action).toBe("Confirmar o CNPJ da empresa.");
  });

  it("without any human trace, do not invent a resumption checkpoint", async () => {
    const cap = newCapture();
    const response = await resume(
      scenarioWithServiceHuman({ chamados: [], eventosDeChamado: [], notas: [] }),
      cap,
    );
    expect(response.ok).toBe(true);
    expect(cap.inserts.find((i) => i.tabela === "lead_checkpoints")).toBeUndefined();
    if (response.ok) expect(response.continuidade.houveAtendimentoHumano).toBe(false);
  });

  it("the return appears on the business timeline", async () => {
    const cap = newCapture();
    await resume(scenarioWithServiceHuman(), cap);

    const activity = cap.inserts.find((i) => i.tabela === "crm_lead_activities");
    expect(activity, "a ida emitia atividade e a volta não emitia nada").toBeDefined();
    expect(activity!.valores).toMatchObject({
      organization_id: ORG,
      lead_id: DEAL,
      type: "handoff_resolved",
      actor_kind: "user",
      performed_by_user_id: ATTENDANT,
    });
  });

  it("automatic return (deadline passed): the trail says it was the deadline, not a person", async () => {
    const cap = newCapture();
    const cron: Actor = { type: "webhook_source", id: "cron:handoff-devolucao" };
    const response = await resume(scenarioWithServiceHuman(), cap, cron, { automatica: { minutos: 60 } });
    expect(response.ok).toBe(true);



    expect(cap.updates.filter((u) => u.tabela === "contacts")).toContainEqual(
      expect.objectContaining({
        valores: expect.objectContaining({ ai_authorized_reason: "automacao:devolucao_apos_prazo" }),
      }),
    );

    expect(cap.updates.find((u) => u.tabela === "conversations")?.valores).toMatchObject({
      bot_silenced_until: null,
      assignee_kind: "ai",
    });

    const activity = cap.inserts.find((i) => i.tabela === "crm_lead_activities");
    expect(activity?.valores).toMatchObject({ type: "handoff_resolved", actor_kind: "system" });
    expect(JSON.stringify(activity?.valores)).toContain("Conversation returned to the agent automatically after 60 min without a reply from the team");
  });

  it("ambiguous business does not become an activity on the wrong card", async () => {
    const cap = newCapture();


    const response = await resume(
      scenarioWithServiceHuman({
        negocios: [
          DEAL_OPEN,
          { ...DEAL_OPEN, id: "77777777-7777-4777-8777-777777777777" },
        ],
      }),
      cap,
    );
    expect(response.ok).toBe(true);
    expect(cap.inserts.find((i) => i.tabela === "crm_lead_activities")).toBeUndefined();
  });

  it("emits the follow-up resume signal and fails loudly if it doesn't leave", async () => {
    const cap = newCapture();
    const response = await resume(scenarioWithServiceHuman(), cap);
    expect(cap.rpc.some((r) => r.fn === "emit_event")).toBe(true);

    const capFailure = newCapture();
    const failed = await resume(
      scenarioWithServiceHuman({ erroDoEmitEvent: { message: "boom" } }),
      capFailure,
    );


    expect(failed).toMatchObject({ ok: false, erro: "resume_signal_failed" });
    expect(response.ok).toBe(true);
  });

  it("conversation from another organization is not found", async () => {
    const cap = newCapture();
    const response = await resume({ conversa: null }, cap);
    expect(response).toMatchObject({ ok: false, erro: "conversation_not_found" });
    expect(cap.updates).toEqual([]);
  });

  it("someone took over in the race: reports conflict WITHOUT details — that's the discriminator", async () => {
    const cap = newCapture();
    const response = await resume(
      scenarioWithServiceHuman({
        updateDaConversaCasa: false,
        contato: { id: CONTACT, ai_opt_out: false, force_human: true },
      }),
      cap,
    );
    expect(response).toMatchObject({ ok: false, erro: "assignment_conflict" });
    expect(response.ok).toBe(false);
    if (!response.ok) expect(response.detalhe).toBeUndefined();
    expect(cap.updates.filter((u) => u.tabela === "contacts")).toEqual([
      { tabela: "contacts", valores: { force_human: false } },
      { tabela: "contacts", valores: { force_human: true } },
    ]);
  });

  it("error when cleaning force_human returns as conflict WITH detail — it's not a race, it's a defect", async () => {
    const cap = newCapture();
    const response = await resume(
      scenarioWithServiceHuman({ erroAoLimparForceHuman: { message: "deadlock detected" } }),
      cap,
    );
    expect(response).toMatchObject({ ok: false, erro: "assignment_conflict" });
    expect(response.ok).toBe(false);
    if (!response.ok) expect(response.detalhe).toBe("deadlock detected");

    expect(cap.updates.filter((u) => u.tabela === "conversations")).toEqual([]);
    expect(cap.rpc).toEqual([]);
    expect(cap.updates.filter((u) => u.tabela === "contacts")).toContainEqual({
      tabela: "contacts",
      valores: { force_human: false },
    });
  });

  it("is idempotent: repeating the conversation with the agent continues returning ok", async () => {
    const cap = newCapture();
    const response = await resume(
      scenarioWithServiceHuman({
        conversa: conversationPastHuman({
          assigned_to_user_id: null,
          assignee_kind: "ai",
          bot_silenced_until: null,
          status: "ai_handling",
        }),
      }),
      cap,
    );
    expect(response.ok).toBe(true);
    if (response.ok) expect(response.jaEstavaComOAgente).toBe(true);
  });

  it("closed conversation is not reopened when you return", async () => {
    const cap = newCapture();
    await resume(
      scenarioWithServiceHuman({
        conversa: conversationPastHuman({ status: "closed", assigned_to_user_id: null }),
      }),
      cap,
    );
    const inConversation = cap.updates.find((u) => u.tabela === "conversations");
    expect(inConversation?.valores.status).toBe("closed");
  });

  it("contact with the permanent lock is NOT returned to the AI: refuses without touching anything", async () => {
    const cap = newCapture();
    const response = await resume(
      scenarioWithServiceHuman({ contato: { id: CONTACT, ai_opt_out: true } }),
      cap,
    );

    expect(response.ok).toBe(false);
    if (!response.ok) expect(response.erro).toBe("contato_sempre_humano");


    expect(cap.updates, "escreveu estado com a trava ligada").toEqual([]);
    expect(cap.inserts).toEqual([]);
    expect(cap.rpc.map((c) => c.fn), "emitiu sinal de retomada").toEqual([]);
  });

  it("AUTOMATIC return (cron) respects the SAME lock — it is the path that the issue measured", async () => {
    const cap = newCapture();
    const cron: Actor = { type: "webhook_source", id: "cron:handoff-devolucao" };
    const response = await resume(
      scenarioWithServiceHuman({ contato: { id: CONTACT, ai_opt_out: true } }),
      cap,
      cron,
      { automatica: { minutos: 60 } },
    );


    expect(response.ok).toBe(false);
    if (!response.ok) expect(response.erro).toBe("contato_sempre_humano");
    expect(cap.updates).toEqual([]);
    expect(cap.rpc).toEqual([]);
  });

  it("contact WITHOUT the permanent lock continues to be returned — control of the same scenario", async () => {
    const cap = newCapture();
    const response = await resume(
      scenarioWithServiceHuman({ contato: { id: CONTACT, ai_opt_out: false } }),
      cap,
    );

    expect(response.ok).toBe(true);
    expect(cap.updates.filter((u) => u.tabela === "contacts")).toContainEqual({
      tabela: "contacts",
      valores: { force_human: false },
    });
  });

  it("mark linked BETWEEN reading and writing: writing checks the mark and nothing is returned", async () => {
    const cap = newCapture();
    const response = await resume(
      scenarioWithServiceHuman({

        contato: { id: CONTACT, ai_opt_out: false, force_human: true },
        marcaNaEscrita: true,
      }),
      cap,
    );

    expect(response.ok).toBe(false);
    if (!response.ok) expect(response.erro).toBe("contato_sempre_humano");


    expect(cap.updates).toEqual([{ tabela: "contacts", valores: { force_human: false } }]);
    expect(cap.inserts).toEqual([]);
    expect(cap.rpc).toEqual([]);
  });

  it("contact reading failing: fail-closed — refuses without writing anything", async () => {
    const cap = newCapture();
    const response = await resume(
      scenarioWithServiceHuman({ erroAoLerContato: { message: "conexao caiu" } }),
      cap,
    );

    expect(response.ok).toBe(false);
    if (!response.ok) expect(response.erro).toBe("contact_state_unreadable");
    expect(cap.updates).toEqual([]);
  });

  it("conversation already closed: the return releases the lock and DOES NOT reopen the service", async () => {
    const cap = newCapture();
    const response = await resume(
      scenarioWithServiceHuman({
        conversa: conversationPastHuman({ status: "closed", assigned_to_user_id: null }),
        contato: { id: CONTACT, ai_opt_out: false },
      }),
      cap,
    );

    expect(response.ok).toBe(true);
    expect(cap.updates.filter((u) => u.tabela === "contacts")).toContainEqual({
      tabela: "contacts",
      valores: { force_human: false },
    });
    const inConversation = cap.updates.find((u) => u.tabela === "conversations");
    expect(inConversation?.valores).toMatchObject({
      status: "closed",
      bot_silenced_until: null,
      assignee_kind: "ai",
    });
  });

  it("close with the contact marked 'always human service': continue with the team, nothing is written", async () => {
    const cap = newCapture();
    const response = await resume(
      scenarioWithServiceHuman({
        conversa: conversationPastHuman({ status: "closed", assigned_to_user_id: null }),
        contato: { id: CONTACT, ai_opt_out: true },
      }),
      cap,
    );

    expect(response.ok).toBe(false);
    if (!response.ok) expect(response.erro).toBe("contato_sempre_humano");
    expect(cap.updates, "a conversa fechou e a trava CONTINUA — é isso que a tela conta").toEqual([]);
    expect(cap.rpc).toEqual([]);
  });
});
