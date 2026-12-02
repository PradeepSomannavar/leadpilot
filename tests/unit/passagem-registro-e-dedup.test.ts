import { beforeEach, describe, expect, it, vi } from "vitest";

import { performHumanHandoff } from "@/lib/agent-engine/agent/human-handoff";
import { montarBriefingDaPassagem } from "@/lib/escalacao/briefing-da-passagem";
import { avisarLeadDoCrm } from "@/lib/ai/handoff/aviso-ao-lead";

const inserted: Array<{ tabela: string; linha: Record<string, unknown> }> = [];
const updated: Array<{ tabela: string; valores: Record<string, unknown> }> = [];
const openInCentral: { valor: { id: string; body: string } | null } = { valor: null };

vi.mock("@/lib/ai/handoff/aviso-ao-lead", () => ({
  avisarLeadDoCrm: vi.fn(async () => ({ avisado: true })),
}));
vi.mock("@/lib/ai/elegibilidade/consulta-supabase", () => ({
  decidirElegibilidadeDaConversaViaSupabase: vi.fn(async () => ({
    permite: true,
    motivo: "autorizado",
    bloqueioPorAllowlist: false,
  })),
}));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(), isServiceRoleConfigured: () => false }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const from = (table: string) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const chain: any = {
        select: () => chain,
        update: (values: Record<string, unknown>) => {
          updated.push({ tabela: table, valores: values });
          return chain;
        },
        insert: (row: Record<string, unknown>) => {
          inserted.push({ tabela: table, linha: row });
          return Promise.resolve({ data: null, error: null });
        },
        eq: () => chain,
        gt: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle: () => {
          if (table === "conversations") {
            return Promise.resolve({
              data: {
                id: CONVERSATION,
                organization_id: ORG,
                contact_id: LEAD,
                last_handoff_at: null,
                last_handoff_reason: null,
                last_outbound_at: null,
              },
              error: null,
            });
          }
          if (table === "agent_inbox_items") {
            return Promise.resolve({ data: openInCentral.valor, error: null });
          }
          return Promise.resolve({ data: null, error: null });
        },
        then: (r: (v: unknown) => unknown) =>
          Promise.resolve({ data: [], error: null }).then(r),
      };
      return chain;
    };
    return {
      from,
      rpc: () => Promise.resolve({ error: null }),
      channel: () => ({ send: async () => undefined }),
      removeChannel: async () => undefined,
    };
  },
}));

import { triggerHandoff } from "@/lib/ai/handoff/orchestrator";

const ORG = "11111111-1111-4111-8111-111111111111";
const LEAD = "22222222-2222-4222-8222-222222222222";
const CONVERSATION = "33333333-3333-4333-8333-333333333333";

function poolFalse() {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    return { rows: [], rowCount: 0 };
  });
  return { pool: { query } as never, chamadas: calls };
}

function logFalse() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

const BRIEFING = montarBriefingDaPassagem({
  checkpoint: {
    commitments: ["enviar o orçamento"],
    objections: [],
    next_action: "ligar amanhã",
    rolling_summary: "O cliente quer remarcar a entrega.",
  },
  pendentesDoCliente: ["dá pra mudar pra sexta?"],
  motivo: { codigo: "requested_human" },
});

function handoffPattern() {
  return { origem: "pedido_explicito", motivoCodigo: "requested_human", briefing: BRIEFING } as const;
}


function insertOfHandoff(calls: Array<{ sql: string; params: unknown[] }>) {
  return calls.find((c) => c.sql.includes("insert into passagens_de_atendimento"));
}

describe("the conversation engine records the passage", () => {
  it("every passage with a declared origin becomes ONE line", async () => {
    const { pool, chamadas: calls } = poolFalse();
    const log = logFalse();

    await performHumanHandoff(
      pool,
      { tenantId: ORG, leadId: LEAD, conversationId: CONVERSATION },
      {
        reason: "requested_human",
        conversationSummary: BRIEFING.body,
        passagem: handoffPattern(),
        avisoAoLead: { avisado: true },
        log: log as never,
      },
    );

    const insert = insertOfHandoff(calls);
    expect(insert, "passagem sem linha é passagem que ninguém consegue reconstruir").toBeDefined();


    expect(insert?.params).toContain(ORG);
    expect(insert?.params).toContain(CONVERSATION);
    expect(insert?.params).toContain("pedido_explicito");
    expect(insert?.params).toContain("requested_human");
    expect(insert?.params).toContain("engine");
    expect(
      insert?.params.some((p) => typeof p === "string" && p.includes("quer remarcar")),
      "o contexto acumulado não chegou à linha — quem assume lê o quê?",
    ).toBe(true);
  });

  it("the client's LITERAL speech goes to her column, not just to the text", async () => {
    const { pool, chamadas: calls } = poolFalse();
    await performHumanHandoff(
      pool,
      { tenantId: ORG, leadId: LEAD, conversationId: CONVERSATION },
      {
        reason: "requested_human",
        conversationSummary: BRIEFING.body,
        passagem: handoffPattern(),
        log: logFalse() as never,
      },
    );
    const insert = insertOfHandoff(calls);
    expect(insert?.params).toContain("dá pra mudar pra sexta?");
  });

  it("insertion takes place AFTER the contact lock is armed", async () => {
    const { pool, chamadas: calls } = poolFalse();
    await performHumanHandoff(
      pool,
      { tenantId: ORG, leadId: LEAD, conversationId: CONVERSATION },
      {
        reason: "requested_human",
        conversationSummary: BRIEFING.body,
        passagem: handoffPattern(),
        log: logFalse() as never,
      },
    );
    const iLock = calls.findIndex((c) => c.sql.includes("set force_human = true"));
    const iHandoff = calls.findIndex((c) =>
      c.sql.includes("insert into passagens_de_atendimento"),
    );
    expect(iLock).toBeGreaterThanOrEqual(0);
    expect(iHandoff).toBeGreaterThan(iLock);
  });

  it("caller without `passagem` does not record line — and still opens notice", async () => {


    const { pool, chamadas: calls } = poolFalse();
    await performHumanHandoff(
      pool,
      { tenantId: ORG, leadId: LEAD, conversationId: CONVERSATION },
      { reason: "requested_human", conversationSummary: "resumo", log: logFalse() as never },
    );
    expect(insertOfHandoff(calls)).toBeUndefined();
    expect(
      calls.some((c) => c.sql.includes("agent_inbox_items")),
      "sem aviso, a passagem é invisível para o time",
    ).toBe(true);
  });
});

describe("the Central's warning: addendum instead of discard", () => {
  it("the warning statement UPDATE the opened item instead of just giving up", async () => {
    const { pool, chamadas: calls } = poolFalse();
    await performHumanHandoff(
      pool,
      { tenantId: ORG, leadId: LEAD, conversationId: CONVERSATION },
      {
        reason: "requested_human",
        conversationSummary: BRIEFING.body,
        passagem: handoffPattern(),
        log: logFalse() as never,
      },
    );
    const notice = calls.find((c) => c.sql.includes("agent_inbox_items"));
    expect(notice).toBeDefined();
    const sql = (notice?.sql ?? "").replace(/\s+/gu, " ");
    expect(
      sql,
      "sem o update, a segunda passagem da mesma conversa é descartada em silêncio",
    ).toContain("update agent_inbox_items");
    expect(sql).toContain("insert into agent_inbox_items");
  });

  it("the key to the warning is CONVERSATION, not contact", async () => {


    const { pool, chamadas: calls } = poolFalse();
    await performHumanHandoff(
      pool,
      { tenantId: ORG, leadId: LEAD, conversationId: CONVERSATION },
      {
        reason: "requested_human",
        conversationSummary: BRIEFING.body,
        passagem: handoffPattern(),
        log: logFalse() as never,
      },
    );
    const notice = calls.find((c) => c.sql.includes("agent_inbox_items"));
    const sql = (notice?.sql ?? "").replace(/\s+/gu, " ");
    expect(sql).toContain("'conversation'");
    expect(sql).not.toContain("'contact'");
    expect(notice?.params, "o aviso aponta para a conversa").toContain(CONVERSATION);
  });

  it("the body of the notice is SHORT: reason in Portuguese and none of the conversation", async () => {
    const { pool, chamadas: calls } = poolFalse();
    await performHumanHandoff(
      pool,
      { tenantId: ORG, leadId: LEAD, conversationId: CONVERSATION },
      {
        reason: "requested_human",
        conversationSummary: BRIEFING.body,
        passagem: handoffPattern(),
        avisoAoLead: { avisado: true },
        log: logFalse() as never,
      },
    );
    const notice = calls.find((c) => c.sql.includes("agent_inbox_items"));
    const body = String(notice?.params?.[2] ?? "");
    expect(body).toContain("The client asked to speak with a person");
    expect(body, "rótulo visível é contrato").toContain("HAS ALREADY been notified");
    expect(body, "código de constraint não é texto para uma pessoa ler").not.toContain(
      "requested_human",
    );
    expect(body, "o conteúdo da conversa vazou para a Central").not.toContain("quer remarcar");
    expect(body).toContain("Open the conversation to see the context.");
  });

  it("notice in the queue does NOT state delivery — and has its own phrase", async () => {
    const { pool, chamadas: calls } = poolFalse();
    await performHumanHandoff(
      pool,
      { tenantId: ORG, leadId: LEAD, conversationId: CONVERSATION },
      {
        reason: "requested_human",
        conversationSummary: BRIEFING.body,
        passagem: handoffPattern(),
        avisoAoLead: {
          avisado: false,
          porque: "na_fila_canal_fora",
          motivoCodigo: "na_fila_canal_fora",
        },
        log: logFalse() as never,
      },
    );
    const notice = calls.find((c) => c.sql.includes("agent_inbox_items"));
    const body = String(notice?.params?.[2] ?? "");
    expect(body).not.toContain("HAS ALREADY been notified");
    expect(body).toContain("The alert stayed queued (the channel is down) — the client hasn't received it yet.");
  });
});

describe("the CRM engine records the passage", () => {
  beforeEach(() => {
    inserted.length = 0;
    updated.length = 0;
    openInCentral.valor = null;
  });

  it("the second engine also becomes a line — with `motor: crm` and the declared origin", async () => {
    const r = await triggerHandoff({
      conversationId: CONVERSATION,
      organizationId: ORG,
      reason: "low_sentiment",
      origem: "sentimento",
    });

    expect(r.triggered).toBe(true);
    const row = inserted.find((i) => i.tabela === "passagens_de_atendimento");
    expect(row, "o motor do CRM abria o aviso sem resumo nenhum — e continua abrindo").toBeDefined();
    expect(row?.linha.motor).toBe("crm");
    expect(row?.linha.origem).toBe("sentimento");
    expect(row?.linha.motivo_codigo).toBe("low_sentiment");
    expect(row?.linha.cliente_avisado).toBe(true);


    expect(vi.mocked(avisarLeadDoCrm)).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ origem: "sentimento" }),
    );
  });

  it("This engine's warning also points to TALK", async () => {
    await triggerHandoff({
      conversationId: CONVERSATION,
      organizationId: ORG,
      reason: "low_sentiment",
      origem: "sentimento",
    });
    const notice = inserted.find((i) => i.tabela === "agent_inbox_items");
    expect(notice?.linha.ref_kind).toBe("conversation");
    expect(notice?.linha.ref_id).toBe(CONVERSATION);
    expect(String(notice?.linha.body)).toContain("The client showed irritation in the conversation");
    expect(String(notice?.linha.body), "código cru na tela de quem opera").not.toContain(
      "low_sentiment",
    );
  });

  it("D11: Jev's perceived irritation is expressed to the team — in the summary and in the warning", async () => {
    await triggerHandoff({
      conversationId: CONVERSATION,
      organizationId: ORG,
      reason: "low_sentiment",
      origem: "sentimento",
      metadata: { sentiment_score: 0, sentiment_engine: "jev" },
    });
    const handoff = inserted.find((i) => i.tabela === "passagens_de_atendimento");
    const notice = inserted.find((i) => i.tabela === "agent_inbox_items");
    expect(String(handoff?.linha.body)).toContain("The client showed irritation in the conversation (detected by Jev)");
    expect(String(notice?.linha.body)).toContain("The client showed irritation in the conversation (detected by Jev)");
  });

  it("D11: without Jev in the measurement, no mark (control)", async () => {
    await triggerHandoff({
      conversationId: CONVERSATION,
      organizationId: ORG,
      reason: "low_sentiment",
      origem: "sentimento",
      metadata: { sentiment_score: 0, sentiment_engine: "llm" },
    });
    const notice = inserted.find((i) => i.tabela === "agent_inbox_items");
    expect(String(notice?.linha.body)).toContain("The client showed irritation in the conversation");
    expect(String(notice?.linha.body)).not.toContain("Jev");
  });

  it("with notice ALREADY opened, the second passage becomes ADDENDUM — it is not discarded", async () => {
    openInCentral.valor = { id: "aviso-1", body: "The client showed irritation in the conversation" };
    await triggerHandoff({
      conversationId: CONVERSATION,
      organizationId: ORG,
      reason: "requested_human",
      origem: "legado_pedido",
    });
    expect(
      inserted.filter((i) => i.tabela === "agent_inbox_items"),
      "dois avisos abertos para a mesma conversa",
    ).toHaveLength(0);
    const adendo = updated.find((u) => u.tabela === "agent_inbox_items");
    expect(adendo, "a informação MAIS RICA era justamente a que se perdia").toBeDefined();
    expect(String(adendo?.valores.body)).toContain("The client showed irritation in the conversation");
    expect(String(adendo?.valores.body)).toContain("The client asked to speak with a person");

    expect(inserted.filter((i) => i.tabela === "passagens_de_atendimento")).toHaveLength(1);
  });
});
