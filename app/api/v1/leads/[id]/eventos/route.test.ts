import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const estado = vi.hoisted(() => ({
  orgId: "22222222-2222-4222-8222-222222222222",
  leadId: "11111111-1111-4111-8111-111111111111",
  leadVisivel: true as boolean,
  eventos: [] as unknown[],
  erroEventos: null as { message: string } | null,
  eqsDoEvento: [] as Array<[string, unknown]>,
  filtrosIn: [] as Array<[string, unknown]>,
  tabelas: [] as string[],
}));

vi.mock("@/lib/auth/require-role", () => ({
  requireRole: vi.fn(async () => ({
    ok: true,
    user: { id: "u-ana", idioma: "pt-BR" },
    org: { orgId: estado.orgId, name: "Org", role: "agent" },
  })),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (tabela: string) => {
      estado.tabelas.push(tabela);
      const cadeia = {
        select: () => cadeia,
        eq: (coluna: string, valor: unknown) => {
          if (tabela === "event_log") estado.eqsDoEvento.push([coluna, valor]);
          return cadeia;
        },
        in: (coluna: string, valores: unknown) => {
          if (tabela === "event_log") estado.filtrosIn.push([coluna, valores]);
          return cadeia;
        },
        order: () => cadeia,
        limit: async () => ({ data: estado.eventos, error: estado.erroEventos }),
        maybeSingle: async () => ({
          data: estado.leadVisivel ? { id: estado.leadId } : null,
          error: null,
        }),
      };
      return cadeia;
    },
  }),
}));

vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { GET } from "./route";

async function pergunta(id = estado.leadId) {
  const res = await GET(new NextRequest(`http://localhost/api/v1/leads/${id}/eventos`), {
    params: Promise.resolve({ id }),
  });
  return {
    status: res.status,
    corpo: (await res.json()) as { data?: { eventos: unknown[] }; error?: { code: string } },
  };
}

function evento(organization_id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    organization_id,
    event_type: "lead.assigned",
    entity_id: estado.leadId,
    created_at: "2026-10-25T12:00:00.000Z",
    payload: { lead_id: estado.leadId, to_user_id: "u-ana" },
    ...extra,
  };
}

beforeEach(() => {
  estado.leadVisivel = true;
  estado.eventos = [];
  estado.erroEventos = null;
  estado.eqsDoEvento = [];
  estado.filtrosIn = [];
  estado.tabelas = [];
});

describe("GET /api/v1/leads/[id]/eventos (#3224)", () => {
    it("returns the reduced events, with recipient taken from the payload", async () => {
    estado.eventos = [
      evento(estado.orgId),
      evento(estado.orgId, {
        event_type: "lead.won",
        created_at: "2026-10-25T12:00:01.000Z",
        payload: { lead_id: estado.leadId, value_cents: 50_000 },
      }),
    ];
    const { status, corpo } = await pergunta();
    expect(status).toBe(200);
    expect(corpo.data?.eventos).toEqual([
      {
        organization_id: estado.orgId,
        event_type: "lead.assigned",
        entity_id: estado.leadId,
        created_at: "2026-10-25T12:00:00.000Z",
        to_user_id: "u-ana",
      },
      {
        organization_id: estado.orgId,
        event_type: "lead.won",
        entity_id: estado.leadId,
        created_at: "2026-10-25T12:00:01.000Z",
        to_user_id: null,
      },
    ]);
  });

    it("(D) the ACTIVE organization reaches SQL, and only notification event types are read", async () => {
    await pergunta();
    // `organization_id` in the clause, not just RLS: a member of two orgs
    // would pass both policies, and the other org's event must never become a notification.
    expect(estado.eqsDoEvento).toEqual([
      ["organization_id", estado.orgId],
      ["entity_kind", "lead"],
      ["entity_id", estado.leadId],
    ]);
    expect(estado.filtrosIn).toEqual([
      ["event_type", ["lead.assigned", "lead.won", "lead.lost"]],
    ]);
  });

    it("(D) a row from another organization that slips into the response is filtered out", async () => {
    estado.eventos = [evento(estado.orgId), evento("outra-organizacao")];
    const { status, corpo } = await pergunta();
    expect(status).toBe(200);
    expect(corpo.data?.eventos).toHaveLength(1);
    expect(corpo.data?.eventos[0]).toMatchObject({ organization_id: estado.orgId });
  });

    it("deal the session can't see → 404, without reading event_log", async () => {
    estado.leadVisivel = false;
    const { status, corpo } = await pergunta();
    expect(status).toBe(404);
    expect(corpo.error?.code).toBe("not_found");
    expect(estado.tabelas).toEqual(["crm_leads"]);
    expect(estado.eqsDoEvento).toEqual([]);
  });

    it("non-UUID id → 404, without touching the database", async () => {
    expect((await pergunta("nao-e-uuid")).status).toBe(404);
    expect(estado.tabelas).toEqual([]);
  });

    it("read failure → 500 (and the hook falls back to silence)", async () => {
    estado.erroEventos = { message: "boom" };
    expect((await pergunta()).status).toBe(500);
  });
});
