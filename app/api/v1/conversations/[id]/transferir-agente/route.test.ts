import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import type pg from "pg";

import { loadPublishedAgentConfigById, type PublishedAgentConfig } from "@/lib/agent-engine/agent/agent-config";
import { agenteDaCampanhaDaConversa } from "@/lib/agent-engine/agent/agente-da-campanha";
import { loadActiveRouter, type LoadedRouter } from "@/lib/agent-engine/agent/router-config";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { createClient } from "@/lib/supabase/server";

import { POST } from "./route";

vi.mock("@/lib/impersonate/support", () => ({
  requireSupportWrite: vi.fn(async () => null),
}));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/agent-engine/agent/router-config", () => ({ loadActiveRouter: vi.fn() }));
vi.mock("@/lib/agent-engine/agent/agente-da-campanha", () => ({ agenteDaCampanhaDaConversa: vi.fn() }));
vi.mock("@/lib/agent-engine/agent/agent-config", () => ({ loadPublishedAgentConfigById: vi.fn() }));

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const USER = "aaaaaaaa-3333-4000-8000-000000000003";
const CONVERSATION = "aaaaaaaa-1111-4000-8000-000000000001";
const SESSION = "aaaaaaaa-8888-4000-8000-000000000001";
const PREVIOUS_AGENT = "aaaaaaaa-2222-4000-8000-000000000001";
const TARGET_AGENT = "aaaaaaaa-2222-4000-8000-000000000002";
const ROUTER = "aaaaaaaa-4444-4000-8000-000000000001";

const authzOk = {
  ok: true as const,
  user: { id: USER, idioma: "pt-BR" },
  org: { orgId: ORG },
};

function sessionClient(conversationVisible: boolean) {
  const filters: Array<[string, unknown]> = [];
  const builder = {
    select: () => builder,
    eq: (column: string, value: unknown) => {
      filters.push([column, value]);
      return builder;
    },
    maybeSingle: async () => ({
      data: conversationVisible ? { id: CONVERSATION } : null,
      error: null,
    }),
  };
  return {
    client: { from: () => builder },
    filtros: filters,
  };
}

interface Write {
  sql: string;
  params: unknown[];
}

function poolFake(options: {
  conversa?: { channel_session_id: string | null; active_ai_agent_id: string | null } | null;
  destinoPublicado?: boolean;
  roteador?: LoadedRouter | null;
} = {}) {
  const conversation =
    options.conversa === undefined
      ? { channel_session_id: SESSION, active_ai_agent_id: PREVIOUS_AGENT }
      : options.conversa;
  const router =
    options.roteador === undefined
      ? {
          id: ROUTER,
          name: "Router",
          classifierModel: null,
          classifierProvider: null,
          sticky: true,
          minConfidence: 0.6,
          fallbackAgentId: null,
          members: [
            { agentId: PREVIOUS_AGENT, intentName: "vendas", intentDescription: "quer comprar", examples: [] },
            { agentId: TARGET_AGENT, intentName: "automacao", intentDescription: "quer automatizar", examples: [] },
          ],
        }
      : options.roteador;
  vi.mocked(loadActiveRouter).mockResolvedValue(router);
  vi.mocked(agenteDaCampanhaDaConversa).mockResolvedValue(null);
  const published: Partial<PublishedAgentConfig> = { agentId: TARGET_AGENT, pausedAt: null };
  vi.mocked(loadPublishedAgentConfigById).mockResolvedValue(
    options.destinoPublicado === false ? null : (published as PublishedAgentConfig),
  );
  const writes: Write[] = [];
  const db = {
    async query(sql: string, params: unknown[] = []) {
      if (/insert into ai_router_decisions/i.test(sql)) {
        writes.push({ sql, params });
        return { rows: [], rowCount: 1 };
      }
      if (/from conversations\s+where organization_id = \$1 and id = \$2/i.test(sql)) {
        return { rows: conversation === null ? [] : [conversation], rowCount: 0 };
      }
      throw new Error(`pool dublê sem resposta para: ${sql.slice(0, 80)}`);
    },
  } as unknown as pg.Pool;
  return { db, escritas: writes };
}

function request(body: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/v1/conversations/${CONVERSATION}/transferir-agente`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const ctx = { params: Promise.resolve({ id: CONVERSATION }) };

describe("POST /api/v1/conversations/[id]/transferir-agente", () => {
  beforeEach(() => {
    vi.mocked(requireRole).mockReset();
    vi.mocked(createClient).mockReset();
    vi.mocked(getRequestPool).mockReset();
    vi.mocked(audit).mockReset();
    process.env.SUPABASE_DB_URL = "postgres://dubl/e";
  });

  it("403: viewer (no write) transfers nothing — reads nothing, writes nothing", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: NextResponse.json({ error: { code: "forbidden_role" } }, { status: 403 }),
    } as never);
    const pool = poolFake();
    vi.mocked(getRequestPool).mockReturnValue(pool.db);

    const res = await POST(request({ agente_id: TARGET_AGENT }), ctx);

    expect(res.status).toBe(403);
    expect(pool.escritas).toHaveLength(0);
    expect(createClient).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("403 before 400: without permission, the invalid id is never even looked at", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: NextResponse.json({ error: { code: "forbidden_role" } }, { status: 403 }),
    } as never);

    const res = await POST(request({ agente_id: TARGET_AGENT }), {
      params: Promise.resolve({ id: "nao-e-uuid" }),
    });

    expect(res.status).toBe(403);
  });

  it("400: invalid id, with permission", async () => {
    vi.mocked(requireRole).mockResolvedValue(authzOk as never);

    const res = await POST(request({ agente_id: TARGET_AGENT }), {
      params: Promise.resolve({ id: "nao-e-uuid" }),
    });

    expect(res.status).toBe(400);
    expect(createClient).not.toHaveBeenCalled();
  });

  it("200: the conversation moves to agent X and the decision is recorded with origin action", async () => {
    vi.mocked(requireRole).mockResolvedValue(authzOk as never);
    const session = sessionClient(true);
    vi.mocked(createClient).mockResolvedValue(session.client as never);
    const pool = poolFake();
    vi.mocked(getRequestPool).mockReturnValue(pool.db);

    const res = await POST(request({ agente_id: TARGET_AGENT }), ctx);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data).toEqual({
      agente_anterior_id: PREVIOUS_AGENT,
      agente_id: TARGET_AGENT,
      intent_name: "automacao",
      router_id: ROUTER,
    });
    // The conversation read is the session organization's — never the body's.
    expect(session.filtros).toEqual([
      ["id", CONVERSATION],
      ["organization_id", ORG],
    ]);
    expect(pool.escritas).toHaveLength(1);
    expect(pool.escritas[0]!.sql).toContain("'transferred'");
    expect(pool.escritas[0]!.sql).toContain("'acao'");
    expect(pool.escritas[0]!.params[2]).toBe(TARGET_AGENT);
    expect(pool.escritas[0]!.params[6]).toBe(PREVIOUS_AGENT);
    expect(pool.escritas[0]!.params[7]).toBe("pedido_do_operador");
    expect(pool.escritas[0]!.params[8]).toBe(USER);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "conversation.ai_agent_transferred", resourceId: CONVERSATION }),
    );
  });

  it("404: conversation out of the requester's reach — nothing is written", async () => {
    vi.mocked(requireRole).mockResolvedValue(authzOk as never);
    vi.mocked(createClient).mockResolvedValue(sessionClient(false).client as never);
    const pool = poolFake();
    vi.mocked(getRequestPool).mockReturnValue(pool.db);

    const res = await POST(request({ agente_id: TARGET_AGENT }), ctx);

    expect(res.status).toBe(404);
    expect(pool.escritas).toHaveLength(0);
  });

  it("409: number without a router — refused with its own code and NOTHING changes", async () => {
    vi.mocked(requireRole).mockResolvedValue(authzOk as never);
    vi.mocked(createClient).mockResolvedValue(sessionClient(true).client as never);
    const pool = poolFake({ roteador: null });
    vi.mocked(getRequestPool).mockReturnValue(pool.db);

    const res = await POST(request({ agente_id: TARGET_AGENT }), ctx);
    const body = await res.json();

    expect(res.status).toBe(409);
    expect(body.error.code).toBe("sem_roteador");
    expect(pool.escritas).toHaveLength(0);
  });

  it("422: unknown agent/outside the organization — refused and NOTHING changes", async () => {
    vi.mocked(requireRole).mockResolvedValue(authzOk as never);
    vi.mocked(createClient).mockResolvedValue(sessionClient(true).client as never);
    const pool = poolFake({ destinoPublicado: false });
    vi.mocked(getRequestPool).mockReturnValue(pool.db);

    const res = await POST(request({ agente_id: TARGET_AGENT }), ctx);
    const body = await res.json();

    expect(res.status).toBe(422);
    expect(body.error.code).toBe("agente_inexistente");
    expect(pool.escritas).toHaveLength(0);
  });

  it("422: the body does not choose the reason — neither one from the vocabulary nor pedido_do_agente", async () => {
    vi.mocked(requireRole).mockResolvedValue(authzOk as never);
    vi.mocked(createClient).mockResolvedValue(sessionClient(true).client as never);
    const pool = poolFake();
    vi.mocked(getRequestPool).mockReturnValue(pool.db);

    for (const motivo of ["pedido_do_agente", "pedido_do_operador", "porque eu quis"]) {
      const res = await POST(request({ agente_id: TARGET_AGENT, motivo }), ctx);
      expect(res.status).toBe(422);
    }
    expect(pool.escritas).toHaveLength(0);
  });
});
