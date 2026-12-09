import { afterEach, describe, expect, it, vi } from "vitest";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import type { AgentOperationContext } from "@/lib/ai/agents/operation";
import { StaleServiceBoundaryError, type ServiceBoundary } from "@/lib/customer-service/fronteira";
import { setExecutionAgentOperation, withServiceJob } from "@/lib/customer-service/fronteira-server";
import type { JobRow, Queryable } from "@/lib/agent-engine/queue/queue";
import type { SendMessageInput } from "@/lib/schemas";
import { createHandlerDouble } from "@/tests/helpers/duble-do-handler";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ storage: { from: () => ({ createSignedUrl: vi.fn() }) } }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));

const ORG = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const SESSION = "44444444-4444-4444-8444-444444444444";
const AGENT = "55555555-5555-4555-8555-555555555555";
const VERSION = "66666666-6666-4666-8666-666666666666";

const BOUNDARY: ServiceBoundary = {
  organization_id: ORG,
  contact_id: CONTACT,
  conversation_id: CONV,
  service_revision: 1,
  demanda_id: null,
  demanda_revision: null,
};
const OPERATION: AgentOperationContext = {
  organizationId: ORG,
  agentId: AGENT,
  versionId: VERSION,
  revision: "3",
};

function world() {
  const state = { pausado: false, revisao: 1, turnoVigente: true };
  const triggers: {
    pausarNaLeituraPg?: number;
    trocarFronteiraNaLeituraPg?: number;
    pausarNaLeituraRest?: number;
  } = {};
  let readingsPgAgent = 0;
  let readingsRestAgent = 0;
  const agent = () => ({
    published_version_id: VERSION,
    operation_revision: "3",
    operation_mode: "automatic",
    paused_at: state.pausado ? "2026-10-05T12:00:00Z" : null,
    archived_at: null,
  });
  const boundary = () => ({
    ...BOUNDARY,
    service_revision: state.revisao,
    status: "open",
    demanda_fechada_em: null,
  });

  const db = {
    query: async (sql: string) => {
      if (sql.includes("from job_queue")) return { rows: [{ current: state.turnoVigente }] };
      if (sql.includes("from ai_agents")) {
        const row = agent();
        readingsPgAgent += 1;
        if (readingsPgAgent === triggers.pausarNaLeituraPg) state.pausado = true;
        if (readingsPgAgent === triggers.trocarFronteiraNaLeituraPg) state.revisao += 1;
        return { rows: [row] };
      }
      if (sql.includes("from conversations c")) return { rows: [boundary()] };
      throw new Error(`sql inesperado no escopo: ${sql.slice(0, 60)}`);
    },
  } as unknown as Queryable;

  const { supabase, capturas, mensagens: messages } = createHandlerDouble({
    conversation: {
      id: CONV,
      organization_id: ORG,
      contact_id: CONTACT,
      channel_session_id: SESSION,
      is_group: false,
      group_chat_id: null,
      contacts: {
        phone_number: "+5531999998888",
        wa_identity: null,
        wa_lid: null,
        is_blocked: false,
      },
      channel_sessions: {
        provider: "waha",
        waha_session_name: "default",
        status: "WORKING",
        archived_at: null,
        metadata: {},
      },
    },
    agente: () => {
      const row = agent();
      readingsRestAgent += 1;
      if (readingsRestAgent === triggers.pausarNaLeituraRest) state.pausado = true;
      return row;
    },
    rpcData: () => boundary(),
  });

  const restOfBoundary = () =>
    capturas.rpcs.filter((r) => r.nome === "fn_service_boundary").length;
  const restDoAgent = () => capturas.selects.ai_agents!.length;
  return { estado: state, gatilhos: triggers, db, supabase, mensagens: messages, restDaFronteira: restOfBoundary, restDoAgente: restDoAgent };
}

const JOB = {
  id: "job-1",
  locked_by: "worker",
  claim_acquired_at: "2026-10-01T00:00:00Z",
  organization_id: ORG,
  contact_id: CONTACT,
  kind: "inbound_turn",
  payload: { service_boundary: BOUNDARY },
} as unknown as JobRow;

function ctxDoAgent(serviceBoundary: ServiceBoundary | undefined, n: number): HandlerCtx {
  return {
    organization_id: ORG,
    actor: { type: "ai_agent", id: "agent-engine", role: "manager" },
    requestId: `req-${n}`,
    serviceBoundary,
    agentOperation: OPERATION,
  };
}
const bubble = (n: number) =>
  ({ conversation_id: CONV, type: "text", body: `bolha ${n}` }) as SendMessageInput;

let postsToChannel = 0;
function channelInAr() {
  postsToChannel = 0;
  vi.stubEnv("WAHA_API_BASE_URL", "http://localhost:3030");
  vi.stubEnv("WAHA_API_KEY", "hash123");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL) => {
      if (String(url).includes("/api/sendText")) postsToChannel += 1;
      return new Response(JSON.stringify({ id: { id: `3EB0${postsToChannel}` } }), { status: 200 });
    }),
  );
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("sending the agent within the scope of the job", () => {
  it("reads the REST once per bubble (on input), not three", async () => {
    channelInAr();
    const m = world();
    await withServiceJob(m.db, JOB, async () => {
      setExecutionAgentOperation(OPERATION);
      await sendMessageHandler(m.supabase, ctxDoAgent(BOUNDARY, 1), bubble(1));
      await sendMessageHandler(m.supabase, ctxDoAgent(BOUNDARY, 2), bubble(2));
    });
    expect(postsToChannel).toBe(2);
    expect(
      m.restDaFronteira(),
      "fn_service_boundary relida pela REST nos cortes que o pg já conferiu",
    ).toBe(2);
    expect(m.restDoAgente(), "ai_agents relido pela REST nos cortes que o pg já conferiu").toBe(2);
  });

  it("⭐ pausing the agent between the 1st and 2nd bubble silences the 2nd", async () => {
    channelInAr();
    const m = world();
    await expect(
      withServiceJob(m.db, JOB, async () => {
        setExecutionAgentOperation(OPERATION);
        await sendMessageHandler(m.supabase, ctxDoAgent(BOUNDARY, 1), bubble(1));
        m.estado.pausado = true;
        await sendMessageHandler(m.supabase, ctxDoAgent(BOUNDARY, 2), bubble(2));
      }),
    ).rejects.toBeInstanceOf(StaleServiceBoundaryError);
    expect(postsToChannel, "a 2ª bolha saiu com o agente pausado").toBe(1);
    expect(m.mensagens.map((r) => r.body)).toEqual(["bolha 1"]);
  });

  it("pausing between cut and beforeSend still bars POST", async () => {
    channelInAr();
    const m = world();

    m.gatilhos.pausarNaLeituraPg = 1;
    await expect(
      withServiceJob(m.db, JOB, async () => {
        setExecutionAgentOperation(OPERATION);
        await sendMessageHandler(m.supabase, ctxDoAgent(BOUNDARY, 1), bubble(1));
      }),
    ).rejects.toBeInstanceOf(StaleServiceBoundaryError);
    expect(postsToChannel).toBe(0);
  });

  it("swapped boundary between cut and beforeSend still raises StaleServiceBoundaryError", async () => {
    channelInAr();
    const m = world();
    m.gatilhos.trocarFronteiraNaLeituraPg = 1;
    await expect(
      withServiceJob(m.db, JOB, async () => {
        setExecutionAgentOperation(OPERATION);

        await sendMessageHandler(m.supabase, ctxDoAgent(undefined, 1), bubble(1));
      }),
    ).rejects.toBeInstanceOf(StaleServiceBoundaryError);
    expect(postsToChannel).toBe(0);
  });

  it("Take over → Return between bubbles keeps the first and silences the old shift", async () => {
    channelInAr();
    const m = world();
    await expect(
      withServiceJob(m.db, JOB, async () => {
        setExecutionAgentOperation(OPERATION);
        await sendMessageHandler(m.supabase, ctxDoAgent(BOUNDARY, 1), bubble(1));
        m.estado.turnoVigente = false;
        await sendMessageHandler(m.supabase, ctxDoAgent(BOUNDARY, 2), bubble(2));
      }),
    ).rejects.toBeInstanceOf(StaleServiceBoundaryError);
    expect(postsToChannel).toBe(1);
    expect(m.mensagens.map((r) => r.body)).toEqual(["bolha 1"]);
  });

  it("scope without agent operation: agent REST remains at the 3 points", async () => {
    channelInAr();
    const m = world();
    await withServiceJob(m.db, JOB, async () => {
      await sendMessageHandler(m.supabase, ctxDoAgent(BOUNDARY, 1), bubble(1));
    });
    expect(m.restDoAgente()).toBe(3);
    expect(m.restDaFronteira()).toBe(1);
  });
});

describe("shipping without execution scope (UI, MCP, automation)", () => {
  it("checks via REST on input, cut and beforeSend", async () => {
    channelInAr();
    const m = world();
    await sendMessageHandler(m.supabase, ctxDoAgent(BOUNDARY, 1), bubble(1));
    expect(postsToChannel).toBe(1);
    expect(m.restDaFronteira()).toBe(3);
    expect(m.restDoAgente()).toBe(3);
  });

  it("pausing between cut and beforeSend stops POST via REST", async () => {
    channelInAr();
    const m = world();

    m.gatilhos.pausarNaLeituraRest = 2;
    await expect(
      sendMessageHandler(m.supabase, ctxDoAgent(BOUNDARY, 1), bubble(1)),
    ).rejects.toBeInstanceOf(StaleServiceBoundaryError);
    expect(postsToChannel).toBe(0);
  });
});
