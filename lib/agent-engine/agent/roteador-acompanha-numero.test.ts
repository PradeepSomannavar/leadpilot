import { describe, expect, it, vi } from "vitest";

import { moverRoteadorParaNumero } from "@/lib/ai/agents/mover-roteador-de-numero";

import type { PublishedAgentConfig } from "./agent-config";
import { resolveTurnAgent } from "./resolve-turn-agent";
import { loadActiveRouter } from "./router-config";

const ORG = "11111111-1111-4111-8111-111111111111";
const ROUTER = "22222222-2222-4222-8222-222222222222";
const NUMBER_OLD = "33333333-3333-4333-8333-333333333333";
const NUMBER_NEW = "44444444-4444-4444-8444-444444444444";
const AGENT_SALES = "55555555-5555-4555-8555-555555555555";


function databaseOfTest() {
  const state = {
    router: {
      id: ROUTER,
      organization_id: ORG,
      name: "Roteador do atendimento",
      channel_session_id: NUMBER_OLD,
      is_active: true,
      config: { sticky: false, min_confidence: 0.6 },
      fallback_agent_id: null,
    },
    canais: [
      { id: NUMBER_OLD, organization_id: ORG, archived_at: "2026-11-01T12:00:00.000Z" },
      { id: NUMBER_NEW, organization_id: ORG, archived_at: null },
    ],
    membros: [
      {
        agent_id: AGENT_SALES,
        intent_name: "vendas",
        intent_description: "quer comprar",
        examples: [] as string[],
        flow_pointer_id: null,
        pipeline_id: null,
        stage_id: null,
        agent_name: "Sales",
        trigger_config: null,
      },
    ],
  };


  const supabase = {
    from(table: string) {
      let requestedArchived = false;
      let requestedOnlyId = false;
      const filters: Array<[string, unknown]> = [];
      const resolveLocal = () => {
        if (table === "ai_routers") {
          return requestedOnlyId
            ? { data: [] as unknown[], error: null }
            : { data: state.router, error: null };
        }
        const id = filters.find(([c]) => c === "id")?.[1];
        const channel = state.canais.find((c) => c.id === id) ?? null;
        if (!channel) return { data: null, error: null };
        return { data: requestedArchived ? channel : { id: channel.id }, error: null };
      };
      const q = {
        select(columns: string) {
          requestedArchived = columns.includes("archived_at");
          requestedOnlyId = columns.trim() === "id";
          return q;
        },
        eq(column: string, value: unknown) {
          filters.push([column, value]);
          return q;
        },
        limit: () => Promise.resolve(resolveLocal()),
        maybeSingle: () => Promise.resolve(resolveLocal()),
        update(values: Record<string, unknown>) {
          state.router = { ...state.router, ...values };
          return {
            eq() {
              return this;
            },
            then: (resolve: (v: unknown) => unknown) =>
              Promise.resolve({ data: null, error: null }).then(resolve),
          };
        },
      };
      return q;
    },
  };


  const pool = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes("from ai_routers")) {
        const [org, session] = params ?? [];
        if (
          state.router.organization_id !== org ||
          state.router.channel_session_id !== session ||
          !state.router.is_active
        ) {
          return { rows: [] };
        }
        return {
          rows: [
            {
              id: state.router.id,
              name: state.router.name,
              config: state.router.config,
              fallback_agent_id: state.router.fallback_agent_id,
            },
          ],
        };
      }
      if (sql.includes("from ai_router_members")) {
        return { rows: state.membros };
      }
      return { rows: [] };
    }),
  };

  return { estado: state, supabase: supabase as never, pool };
}

function configOfAgent(): PublishedAgentConfig {
  return {
    agentId: AGENT_SALES,
    versionId: "v-vendas",
    agentName: "Sales",
    systemPrompt: "prompt",
    provider: "anthropic",
    model: "claude-haiku-4-5",
    credentialId: null,
    maxSteps: 5,
    historyMessageWindow: 20,
    historyTokenWindow: 4000,
    handoffKeywords: [],
    handoffToolEnabled: false,
    proposalAiDraftEnabled: true,
    splitMessages: false,
    splitMaxChars: 900,
    inboundDebounceMs: null,
    replyMinIntervalMs: null,
    multimodalInput: false,
    casesEnabled: false,
    toolIds: [],
    knowledgeSourceIds: [],
    skillNames: null,
    activeKbVersionId: null,
    ragTopK: 5,
    ragSimilarityThreshold: 0.72,
    janelaDeAtendimento: null,
    versionCreatedBy: null,
    operatorEnabled: false,
    operatorModel: null,
    operatorToolIds: [],
    pipelineIds: [],
    agentCreatedBy: null,
    vozEnabled: false,
    vozQuando: "espelhar",
  };
}


async function turnInNumber(pool: unknown, channelSessionId: string) {
  return resolveTurnAgent(
    pool as never,
    { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never,
    {
      tenantId: ORG,
      leadId: "contato-1",
      jobId: "job-1",
      channelSessionId,
      conversationId: "conversa-1",
      signal: "quanto custa o plano?",
      stickyAgentId: null,
      stickyIntent: null,
    },
    {
      log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      loadActiveRouter: (db: never, org: string, sessionLocal: string) =>
        loadActiveRouter(db, org, sessionLocal),
      loadPublishedAgentConfigById: vi.fn(async () => configOfAgent()),
      loadPublishedAgentConfig: vi.fn(async () => configOfAgent()),
      classifyIntent: vi.fn(async () => ({ intentName: "vendas", confidence: 0.92 })),
      carregarFatosDoCrmDoContato: vi.fn(async () => ({
        fatos: { funis: [], etiquetas: [], funisOmitidos: 0, etiquetasOmitidas: 0 },
        motivo: null,
      })),
      consultarJev: vi.fn(() => ({
        estado: Promise.resolve("desligada" as const),
        escolha: Promise.resolve(null),
        modo: Promise.resolve("comparacao" as const),
        observar: vi.fn(),
      })),
      temIaDeSempre: vi.fn(async () => true),
    } as never,
  );
}

describe("#4340 — turn follows the router to the new number", () => {
  it("negative control: before moving, the new number finds no router", async () => {
    const database = databaseOfTest();

    const before = await turnInNumber(database.pool, NUMBER_NEW);

    expect(before.routerId, "o número novo achou um roteador antes de existir um").toBeNull();
    expect(before.outcome).toBe("no_router");
  });

  it("after moving, turns on the new number classify using the moved router", async () => {
    const databaseLocal = databaseOfTest();

    const change = await moverRoteadorParaNumero(databaseLocal.supabase, {
      organizationId: ORG,
      routerId: ROUTER,
      novoChannelSessionId: NUMBER_NEW,
      quemMoveu: { userId: null, apiTokenId: null, requestId: "req-1" },
    });
    expect(change).toMatchObject({ ok: true, de: NUMBER_OLD, para: NUMBER_NEW });

    const after = await turnInNumber(databaseLocal.pool, NUMBER_NEW);

    expect(after.outcome, "o turno no número novo não foi classificado").toBe("classified");
    expect(after.routerId).toBe(ROUTER);
    expect(after.intentName).toBe("vendas");
    expect(after.config?.agentId, "o turno não foi para o agente da intenção").toBe(AGENT_SALES);


    const reads = databaseLocal.pool.query.mock.calls
      .filter(([sql]) => sql.includes("from ai_routers"))
      .map(([, params]) => params?.[1]);
    expect(reads).toContain(NUMBER_NEW);
  });

  it("old archived number stops deciding; router does not remain on both", async () => {
    const databaseLocal2 = databaseOfTest();

    await moverRoteadorParaNumero(databaseLocal2.supabase, {
      organizationId: ORG,
      routerId: ROUTER,
      novoChannelSessionId: NUMBER_NEW,
      quemMoveu: { userId: null, apiTokenId: null, requestId: "req-1" },
    });

    const old = await turnInNumber(databaseLocal2.pool, NUMBER_OLD);

    expect(old.outcome).toBe("no_router");
    expect(old.routerId).toBeNull();
  });
});
