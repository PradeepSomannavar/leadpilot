import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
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
    org: { orgId: state.orgId, name: "Org", role: "agent" },
  })),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      state.tabelas.push(table);
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => {
          if (table === "event_log") state.eqsDoEvento.push([column, value]);
          return chain;
        },
        in: (column: string, values: unknown) => {
          if (table === "event_log") state.filtrosIn.push([column, values]);
          return chain;
        },
        order: () => chain,
        limit: async () => ({ data: state.eventos, error: state.erroEventos }),
        maybeSingle: async () => ({
          data: state.leadVisivel ? { id: state.leadId } : null,
          error: null,
        }),
      };
      return chain;
    },
  }),
}));

vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import { GET } from "./route";

async function ask(id = state.leadId) {
  const res = await GET(new NextRequest(`http://localhost/api/v1/leads/${id}/eventos`), {
    params: Promise.resolve({ id }),
  });
  return {
    status: res.status,
    corpo: (await res.json()) as { data?: { eventos: unknown[] }; error?: { code: string } },
  };
}

function event(organization_id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    organization_id,
    event_type: "lead.assigned",
    entity_id: state.leadId,
    created_at: "2026-10-25T12:00:00.000Z",
    payload: { lead_id: state.leadId, to_user_id: "u-ana" },
    ...extra,
  };
}

beforeEach(() => {
  state.leadVisivel = true;
  state.eventos = [];
  state.erroEventos = null;
  state.eqsDoEvento = [];
  state.filtrosIn = [];
  state.tabelas = [];
});

describe("GET /api/v1/leads/[id]/eventos (#3224)", () => {
    it("returns the reduced events, with recipient taken from the payload", async () => {
    state.eventos = [
      event(state.orgId),
      event(state.orgId, {
        event_type: "lead.won",
        created_at: "2026-10-25T12:00:01.000Z",
        payload: { lead_id: state.leadId, value_cents: 50_000 },
      }),
    ];
    const { status, corpo: body } = await ask();
    expect(status).toBe(200);
    expect(body.data?.eventos).toEqual([
      {
        organization_id: state.orgId,
        event_type: "lead.assigned",
        entity_id: state.leadId,
        created_at: "2026-10-25T12:00:00.000Z",
        to_user_id: "u-ana",
      },
      {
        organization_id: state.orgId,
        event_type: "lead.won",
        entity_id: state.leadId,
        created_at: "2026-10-25T12:00:01.000Z",
        to_user_id: null,
      },
    ]);
  });

    it("(D) the ACTIVE organization reaches SQL, and only notification event types are read", async () => {
    await ask();
    // `organization_id` in the clause, not just RLS: a member of two orgs
    // would pass both policies, and the other org's event must never become a notification.
    expect(state.eqsDoEvento).toEqual([
      ["organization_id", state.orgId],
      ["entity_kind", "lead"],
      ["entity_id", state.leadId],
    ]);
    expect(state.filtrosIn).toEqual([
      ["event_type", ["lead.assigned", "lead.won", "lead.lost"]],
    ]);
  });

    it("(D) a row from another organization that slips into the response is filtered out", async () => {
    state.eventos = [event(state.orgId), event("outra-organizacao")];
    const { status, corpo: body } = await ask();
    expect(status).toBe(200);
    expect(body.data?.eventos).toHaveLength(1);
    expect(body.data?.eventos[0]).toMatchObject({ organization_id: state.orgId });
  });

    it("deal the session can't see → 404, without reading event_log", async () => {
    state.leadVisivel = false;
    const { status, corpo: body } = await ask();
    expect(status).toBe(404);
    expect(body.error?.code).toBe("not_found");
    expect(state.tabelas).toEqual(["crm_leads"]);
    expect(state.eqsDoEvento).toEqual([]);
  });

    it("non-UUID id → 404, without touching the database", async () => {
    expect((await ask("nao-e-uuid")).status).toBe(404);
    expect(state.tabelas).toEqual([]);
  });

    it("read failure → 500 (and the hook falls back to silence)", async () => {
    state.erroEventos = { message: "boom" };
    expect((await ask()).status).toBe(500);
  });
});
