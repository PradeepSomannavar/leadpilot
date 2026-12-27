import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  role: vi.fn(),
  support: vi.fn(),
  audit: vi.fn(),
  criarClientDeSessao: vi.fn(),
  criarClientAdmin: vi.fn(),
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: deps.role }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: deps.support }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/supabase/server", () => ({ createClient: deps.criarClientDeSessao }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: deps.criarClientAdmin }));

import { GET, POST } from "@/app/api/v1/agenda/enderecos/route";

const ORG = "11111111-1111-4111-8111-111111111111";
const EU = "22222222-2222-4222-8222-222222222222";

function makeInsertClient(outcome: {
  data?: { address: string } | null;
  error?: { code: string; message: string } | null;
}) {
  const capturado: { payload?: Record<string, unknown> } = {};
  return {
    capturado,
    client: {
      from: () => ({
        insert: (payload: Record<string, unknown>) => {
          capturado.payload = payload;
          return {
            select: () => ({
              single: async () => ({
                data: outcome.data ?? null,
                error: outcome.error ?? null,
              }),
            }),
          };
        },
      }),
    },
  };
}

function req(body: unknown) {
  return new Request("http://localhost/api/v1/agenda/enderecos", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  deps.support.mockResolvedValue(null);
  deps.role.mockResolvedValue({
    ok: true,
    user: { id: EU },
    org: { orgId: ORG },
  });
});

describe("POST /api/v1/agenda/enderecos", () => {
  it("uses the SESSION client — RLS authorizes access, while admin would bypass it", async () => {
    const { client, capturado } = makeInsertClient({ data: { address: "Sala 2" } });
    deps.criarClientDeSessao.mockResolvedValue(client);

    const res = await POST(req({ address: "Sala 2" }));
    expect(res.status).toBe(201);
    expect(deps.criarClientAdmin).not.toHaveBeenCalled();
    expect(capturado.payload?.organization_id).toBe(ORG);
    expect(capturado.payload?.address).toBe("Sala 2");
    expect(capturado.payload?.created_by).toBe(EU);
    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "agenda.endereco_salvo", organizationId: ORG }),
    );
  });

  it("ignores organization_id in the body — the organization comes from the session", async () => {
    const { client, capturado } = makeInsertClient({ data: { address: "Sala 2" } });
    deps.criarClientDeSessao.mockResolvedValue(client);

    await POST(req({ address: "Sala 2", organization_id: "33333333-3333-4333-8333-333333333333" }));
    expect(capturado.payload?.organization_id).toBe(ORG);
  });

  it("an address already saved (23505) returns 200 without auditing again", async () => {
    const { client } = makeInsertClient({
      error: { code: "23505", message: "duplicate key" },
    });
    deps.criarClientDeSessao.mockResolvedValue(client);

    const res = await POST(req({ address: "Sala 2" }));
    expect(res.status).toBe(200);
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it("an empty value does not reach the write", async () => {
    const res = await POST(req({ address: "   " }));
    expect(res.status).toBe(422);
    expect(deps.criarClientDeSessao).not.toHaveBeenCalled();
  });

  it("read-only support is blocked before any side effect", async () => {
    deps.support.mockResolvedValue(new Response("readonly", { status: 403 }));
    expect((await POST(req({ address: "Sala 2" }))).status).toBe(403);
    expect(deps.role).not.toHaveBeenCalled();
    expect(deps.criarClientDeSessao).not.toHaveBeenCalled();
  });
});

function makeListClient() {
  const orgs: string[] = [];
  const thenable = () => {
    const q = {
      select: () => q,
      eq: (col: string, val: string) => {
        if (col === "organization_id") orgs.push(val);
        return q;
      },
      not: () => q,
      ilike: () => q,
      order: () => q,
      limit: () => q,
      then: (resolve: (v: { data: unknown[]; error: null }) => unknown) =>
        Promise.resolve(resolve({ data: [], error: null })),
    };
    return q;
  };
  return { orgs, client: { from: () => thenable() } };
}

describe("GET /api/v1/agenda/enderecos", () => {
  it("rejects an oversized search before querying", async () => {
    const res = await GET(
      new Request(`http://localhost/api/v1/agenda/enderecos?q=${"x".repeat(101)}`),
    );
    expect(res.status).toBe(422);
    expect(deps.criarClientDeSessao).not.toHaveBeenCalled();
  });

  it("filters every source by the session's organization_id, never the query string", async () => {
    const { client, orgs } = makeListClient();
    deps.criarClientDeSessao.mockResolvedValue(client);

    const res = await GET(
      new Request(`http://localhost/api/v1/agenda/enderecos?organization_id=${"3".repeat(36)}`),
    );
    expect(res.status).toBe(200);
    expect(orgs).toEqual([ORG, ORG, ORG]);
  });
});
