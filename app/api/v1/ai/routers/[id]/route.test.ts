import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({})) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => undefined) }));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const ROUTER_ID = "55555555-5555-4555-8555-555555555555";
const OLD_NUMBER = "66666666-6666-4666-8666-666666666666";
const NEW_NUMBER = "77777777-7777-4777-8777-777777777777";

function authenticated(role: "agent" | "admin" = "admin") {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: {
      id: USER_ID,
      email: "a@example.com",
      full_name: null,
      avatar_url: null,
      is_platform_admin: false,
      idioma: "en" as const,
      organizations: [{ organization_id: ORG_ID, organization_name: "Org", role }],
    },
    org: { orgId: ORG_ID, name: "Org", role },
  } as Awaited<ReturnType<typeof requireRole>>);
}

interface Scenario {
  /** `archived_at` of the number the router is on today. `null` = connected. */
  antigoArquivadoEm?: string | null;
  /** Does the new number already have a router? */
  novoOcupado?: boolean;
}

/** Fake PostgREST in the slice that the PATCH (and the move) query. */
function fakeAdmin(scenario: Scenario = {}) {
  const channel = (id: string, archived_at: string | null) => ({
    id,
    organization_id: ORG_ID,
    archived_at,
  });
  const channels = [
    channel(
      OLD_NUMBER,
      scenario.antigoArquivadoEm === undefined ? "2026-11-01T00:00:00.000Z" : scenario.antigoArquivadoEm,
    ),
    channel(NEW_NUMBER, null),
  ];

  const db = {
    from(table: string) {
      let columns = "";
      const filters: Array<[string, unknown]> = [];
      const resolver = () => {
        if (table === "channel_sessions") {
          const id = filters.find(([c]) => c === "id")?.[1];
          const found = channels.find((c) => c.id === id) ?? null;
          if (!found) return { data: null, error: null };
          return { data: columns.includes("archived_at") ? found : { id: found.id }, error: null };
        }
        if (table === "ai_routers") {
          // `select("id")` is the occupant check; the detail asks for more columns.
          if (columns.trim() === "id") {
            return {
              data: (scenario.novoOcupado ? [{ id: "ocupante" }] : []) as unknown[],
              error: null,
            };
          }
          if (columns.includes("channel_session_id")) {
            return {
              data: {
                id: ROUTER_ID,
                name: "Router",
                channel_session_id: OLD_NUMBER,
              },
              error: null,
            };
          }
          return { data: { id: ROUTER_ID, config: {}, fallback_agent_id: null }, error: null };
        }
        return { data: null, error: null };
      };
      const q = {
        select(c: string) {
          columns = c;
          return q;
        },
        eq(column: string, value: unknown) {
          filters.push([column, value]);
          return q;
        },
        is: () => q,
        order: () => q,
        limit: () => Promise.resolve(resolver()),
        maybeSingle: () => Promise.resolve(resolver()),
        update() {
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

  return db as unknown as ReturnType<typeof createAdminClient>;
}

async function callPatch(body: unknown) {
  const { PATCH } = await import("./route");
  return PATCH(
    new NextRequest(`http://x/api/v1/ai/routers/${ROUTER_ID}`, {
      method: "PATCH",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    }),
    { params: Promise.resolve({ id: ROUTER_ID }) },
  );
}

describe("GET /api/v1/ai/routers/:id", () => {
  it("returns each member's flow_pointer_id", async () => {
    authenticated("agent");

    const selects: Record<string, string> = {};
    const chain = (table: string, result: unknown) => {
      const q = {
        select(cols: string) {
          selects[table] = cols;
          return q;
        },
        eq() {
          return q;
        },
        maybeSingle: () => Promise.resolve({ data: result, error: null }),
        order: () => Promise.resolve({ data: result, error: null }),
      };
      return q;
    };
    vi.mocked(createAdminClient).mockReturnValue({
      from: (table: string) =>
        table === "ai_routers"
          ? chain(table, { id: ROUTER_ID, name: "R" })
          : chain(table, [{ id: "m1", flow_pointer_id: "77777777-7777-4777-8777-777777777777" }]),
    } as unknown as ReturnType<typeof createAdminClient>);

    const { GET } = await import("./route");
    const res = await GET(new NextRequest(`http://x/api/v1/ai/routers/${ROUTER_ID}`), {
      params: Promise.resolve({ id: ROUTER_ID }),
    });

    expect(res.status).toBe(200);
    expect(selects.ai_router_members).toContain("flow_pointer_id");
  });
});

describe("#4340 — PATCH moves the router to the new number", () => {
  it("current number archived: accepts the channel_session_id and audits 'from X to Y'", async () => {
    authenticated();
    vi.mocked(audit).mockClear();
    vi.mocked(createAdminClient).mockReturnValue(fakeAdmin());

    const res = await callPatch({ channel_session_id: NEW_NUMBER });

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      data: { id: ROUTER_ID, de: OLD_NUMBER, para: NEW_NUMBER, movido: true },
    });
    expect(audit, "a mudança de número não foi auditada").toHaveBeenCalledTimes(1);
    expect(vi.mocked(audit).mock.calls[0]?.[0]).toMatchObject({
      action: "ai.router_channel_moved",
      resourceId: ROUTER_ID,
      metadata: { de: OLD_NUMBER, para: NEW_NUMBER },
    });
  });

  it("current number CONNECTED: 422 and nothing is moved — the route doesn't swap a live number", async () => {
    authenticated();
    vi.mocked(audit).mockClear();
    vi.mocked(createAdminClient).mockReturnValue(fakeAdmin({ antigoArquivadoEm: null }));

    const res = await callPatch({ channel_session_id: NEW_NUMBER });

    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ error: { code: "numero_atual_ainda_ativo" } });
    expect(audit).not.toHaveBeenCalled();
  });

  it("new number that already has a router: 409, no move and no audit", async () => {
    authenticated();
    vi.mocked(audit).mockClear();
    vi.mocked(createAdminClient).mockReturnValue(fakeAdmin({ novoOcupado: true }));

    const res = await callPatch({ channel_session_id: NEW_NUMBER });

    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { code: "router_already_exists" } });
    expect(audit).not.toHaveBeenCalled();
  });

  it("channel_session_id that isn't a uuid: validation 422, without touching the database", async () => {
    authenticated();
    vi.mocked(createAdminClient).mockReturnValue(fakeAdmin());

    const res = await callPatch({ channel_session_id: "nao-e-uuid" });

    expect(res.status).toBe(422);
  });
});
