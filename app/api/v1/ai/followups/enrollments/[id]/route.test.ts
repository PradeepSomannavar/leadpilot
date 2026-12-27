import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const deps = vi.hoisted(() => ({ role: vi.fn(), client: vi.fn(), admin: vi.fn() }));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: deps.role }));
vi.mock("@/lib/supabase/server", () => ({ createClient: deps.client }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: deps.admin }));
vi.mock("@/lib/audit", () => ({ isServiceRoleConfigured: () => true }));

import { GET } from "./route";

const ID = "11111111-1111-4111-8111-111111111111";
const ORG = "org-da-sessao";
const MEMBER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MEMBER_WITHOUT_NAME = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OUTSIDE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const USERS: Record<string, { email: string; user_metadata: Record<string, unknown> }> = {
  [MEMBER]: { email: "ana@exemplo.com", user_metadata: { full_name: "Ana" } },
  [MEMBER_WITHOUT_NAME]: { email: "bia@exemplo.com", user_metadata: {} },
  [OUTSIDE]: { email: "carol@exemplo.com", user_metadata: { full_name: "Carol" } },
};

function chain(end: unknown) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const c: any = {
    select: () => c,
    eq: () => c,
    order: () => c,
    limit: () => c,
    maybeSingle: async () => end,
    then: (res: (v: unknown) => unknown) => Promise.resolve(end).then(res),
  };
  return c;
}

function sessionClient() {
  const row = {
    id: ID,
    status: "active",
    contact_id: "ct",
    pointer_id: "pt",
    version_id: "vs",
    current_node_id: "n1",
    next_eval_at: null,
    claimed_until: null,
    started_at: "2026-11-01T00:00:00Z",
    completed_at: null,
    updated_at: "2026-11-01T00:00:00Z",
    outcome: null,
    cancel_reason: null,
    last_error: null,
    attempts: 0,
    max_attempts: 3,
    steps_taken: 1,
    timing_plan: null,
    contacts: { id: "ct", name: "Client", display_name: null, phone_number: null },
    followup_flow_pointers: { name: "Flow" },
    ai_agents: null,
    followup_flow_versions: null,
  };
  const events = [MEMBER, MEMBER_WITHOUT_NAME, OUTSIDE].map((actor, i) => ({
    id: `ev${i}`,
    node_id: "n1",
    event_type: "manual_skip",
    payload: { actor_user_id: actor },
    created_at: "2026-11-01T00:00:00Z",
  }));
  return {
    from: (table: string) =>
      table === "followup_enrollments"
        ? chain({ data: row, error: null })
        : chain({ data: events, error: null }),
  };
}

function installAdmin() {
  let org: unknown = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const links: any = {
    select: () => links,
    eq: (_col: string, v: unknown) => ((org = v), links),
    in: async () => ({
      data: org === ORG ? [{ user_id: MEMBER }, { user_id: MEMBER_WITHOUT_NAME }] : [],
      error: null,
    }),
  };
  return {
    from: () => links,
    rpc: async (fn: string, args: { p_org: string; p_ids: string[] }) => {
      if (fn !== "fn_nomes_dos_membros") return { data: null, error: { message: "rpc inesperado" } };
      const daOrg = args.p_org === ORG ? [MEMBER, MEMBER_WITHOUT_NAME] : [];
      return {
        data: args.p_ids
          .filter((id) => daOrg.includes(id))
          .map((id) => ({
            user_id: id,
            full_name: (USERS[id]?.user_metadata.full_name as string | undefined) ?? null,
            email: USERS[id]?.email ?? null,
          })),
        error: null,
      };
    },
    auth: {
      admin: {
        getUserById: async (id: string) => ({ data: { user: USERS[id] ?? null }, error: null }),
      },
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  deps.role.mockResolvedValue({ ok: true, user: { id: "eu", idioma: "pt-BR" }, org: { orgId: ORG, role: "viewer" } });
  deps.client.mockResolvedValue(sessionClient());
  deps.admin.mockImplementation(installAdmin);
});

describe("GET /api/v1/ai/followups/enrollments/:id — authors", () => {
  it("only an organization member gets a name, and only full_name (never email)", async () => {
    const res = await GET(new NextRequest(`http://localhost/x/${ID}`), {
      params: Promise.resolve({ id: ID }),
    } as never);
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as { data: { autores: Record<string, string> } };

    expect(data.autores).toEqual({ [MEMBER]: "Ana" });
    expect(JSON.stringify(data.autores)).not.toContain("@");
  });
});
