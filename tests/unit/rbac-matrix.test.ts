import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { loadAuthUser, orgAtivaSemPortao, resolveActiveOrg } from "@/lib/auth/server";
import { audit } from "@/lib/audit";
import { createClient } from "@/lib/supabase/server";
import type { AuthUser, Role } from "@/lib/auth/types";

vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(),
  resolveActiveOrg: vi.fn(),
  orgAtivaSemPortao: vi.fn(),
  // Sessão sem dívida de MFA: estes testes medem RBAC, não o gate de
  // segundo fator (que tem suíte própria em require-role-mfa.test.ts).
  mfaEmDivida: vi.fn(async () => false),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: () => false,
  hashEmail: (e: string) => e,
}));

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";

function makeSupabaseStub(role: Role | null, tables: Record<string, unknown> = {}) {
  const chainFor = (table: string) => {
    const result = {
      data: table in tables ? tables[table] : [],
      error: null,
      count: 0,
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const proxy: any = new Proxy(() => proxy, {
      get(_t, prop) {
        if (prop === "then") {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          return (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject);
        }
        return () => proxy;
      },
      apply: () => proxy,
    });
    return proxy;
  };
  return {
    auth: {
      getUser: async () =>
        role
          ? { data: { user: { id: USER_ID } }, error: null }
          : { data: { user: null }, error: null },
    },
    from: (table: string) => chainFor(table),
    rpc: async (fn: string) =>
      fn === "fn_user_role_in_org" ? { data: role, error: null } : { data: null, error: null },
  };
}

function session(role: Role | null, tables: Record<string, unknown> = {}) {
  const user: AuthUser | null = role
    ? {
        id: USER_ID,
        email: "user@example.com",
        full_name: null,
        avatar_url: null,
        is_platform_admin: false,
        idioma: "en" as const,
        organizations: [{ organization_id: ORG_ID, organization_name: "Org", role }],
      }
    : null;
  vi.mocked(loadAuthUser).mockResolvedValue(user);
  vi.mocked(resolveActiveOrg).mockResolvedValue(
    role ? { orgId: ORG_ID, name: "Org", role } : null,
  );
  vi.mocked(orgAtivaSemPortao).mockResolvedValue(
    role ? { orgId: ORG_ID, name: "Org", role, org_status: "active" } : null,
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  vi.mocked(createClient).mockResolvedValue(makeSupabaseStub(role, tables) as any);
}

async function errorCode(res: Response): Promise<string> {
  const body = (await res.json()) as { error?: { code?: string } };
  return body.error?.code ?? "";
}

const req = (url: string, init?: { method?: string; body?: string }) =>
  new NextRequest(`http://localhost${url}`, init);
const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("grupo settings/api-tokens (admin)", () => {
  it("GET nega 403 para manager", async () => {
    session("manager");
    const { GET } = await import("@/app/api/v1/settings/api-tokens/route");
    const res = await GET(req("/api/v1/settings/api-tokens"));
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe("forbidden_role");
  });

  it("GET permite 200 para admin", async () => {
    session("admin");
    const { GET } = await import("@/app/api/v1/settings/api-tokens/route");
    const res = await GET(req("/api/v1/settings/api-tokens"));
    expect(res.status).toBe(200);
  });
});

describe("grupo team (read manager+, write admin)", () => {
  it("GET /team nega 403 para agent", async () => {
    session("agent");
    const { GET } = await import("@/app/api/v1/team/route");
    const res = await GET(req("/api/v1/team"));
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe("forbidden_role");
  });

  it("GET /team permite 200 para manager", async () => {
    session("manager");
    const { GET } = await import("@/app/api/v1/team/route");
    const res = await GET(req("/api/v1/team"));
    expect(res.status).toBe(200);
  });

  it("PATCH /team/[user_id]/role nega 403 para manager + audita authz.denied", async () => {
    session("manager");
    const { PATCH } = await import("@/app/api/v1/team/[user_id]/role/route");
    const res = await PATCH(
      req("/api/v1/team/x/role", { method: "PATCH", body: JSON.stringify({ role: "admin" }) }),
      params({ user_id: USER_ID }),
    );
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe("forbidden_role");
    expect(vi.mocked(audit).mock.calls.some(([e]) => e.action === "authz.denied")).toBe(true);
  });
});

describe("grupo audit (manager+)", () => {
  it("GET /audit nega 403 para agent", async () => {
    session("agent");
    const { GET } = await import("@/app/api/v1/audit/route");
    const res = await GET(req("/api/v1/audit"));
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe("forbidden_role");
  });
});

describe("grupo inbox/conversations (read agent 200, write viewer 403)", () => {
  it("GET /conversations permite 200 para agent", async () => {
    session("agent");
    const { GET } = await import("@/app/api/v1/conversations/route");
    const res = await GET(req("/api/v1/conversations"));
    expect(res.status).toBe(200);
  });

  it("POST /conversations/[id]/claim nega 403 para viewer", async () => {
    session("viewer");
    const { POST } = await import("@/app/api/v1/conversations/[id]/claim/route");
    const res = await POST(
      req("/api/v1/conversations/c1/claim", { method: "POST", body: "{}" }),
      params({ id: "c1" }),
    );
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe("forbidden_role");
  });

  it("POST /conversations/[id]/media nega 403 para viewer", async () => {
    session("viewer");
    const { POST } = await import("@/app/api/v1/conversations/[id]/media/route");
    const res = await POST(
      req("/api/v1/conversations/c1/media", { method: "POST" }),
      params({ id: "c1" }),
    );
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe("forbidden_role");
  });

  it("POST /conversations/[id]/media deixa agent passar do gate de role", async () => {
    session("agent");
    const { POST } = await import("@/app/api/v1/conversations/[id]/media/route");
    const res = await POST(
      req("/api/v1/conversations/c1/media", { method: "POST" }),
      params({ id: "c1" }),
    );
    expect(res.status).not.toBe(403);
  });

  it("PATCH /conversations/[id] nega 403 para viewer", async () => {
    session("viewer");
    const { PATCH } = await import("@/app/api/v1/conversations/[id]/route");
    const res = await PATCH(
      req("/api/v1/conversations/c1", { method: "PATCH", body: JSON.stringify({ status: "closed" }) }),
      params({ id: "c1" }),
    );
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe("forbidden_role");
  });
});

describe("grupo leads (read agent 200, write viewer 403)", () => {
  it("GET /pipelines/[id]/board permite 200 para agent", async () => {
    session("agent", {
      crm_pipelines: { id: "p1", name: "Pipeline", settings: {} },
      crm_stages: [],
      crm_leads: [],
    });
    const { GET } = await import("@/app/api/v1/pipelines/[id]/board/route");
    const res = await GET(req("/api/v1/pipelines/p1/board"), params({ id: "p1" }));
    expect(res.status).toBe(200);
  });

  it("POST /leads nega 403 para viewer + audita authz.denied", async () => {
    session("viewer");
    const { POST } = await import("@/app/api/v1/leads/route");
    const res = await POST(
      req("/api/v1/leads", { method: "POST", body: JSON.stringify({ name: "X" }) }),
    );
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe("forbidden_role");
    expect(vi.mocked(audit).mock.calls.some(([e]) => e.action === "authz.denied")).toBe(true);
  });

  it("POST /leads/[id]/move nega 403 para viewer", async () => {
    session("viewer");
    const { POST } = await import("@/app/api/v1/leads/[id]/move/route");
    const res = await POST(
      req("/api/v1/leads/l1/move", { method: "POST", body: JSON.stringify({ stage_id: "s1" }) }),
      params({ id: "l1" }),
    );
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe("forbidden_role");
  });
});
