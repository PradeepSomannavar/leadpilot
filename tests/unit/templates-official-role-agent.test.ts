import { readFileSync } from "node:fs";

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET, PATCH, POST } from "@/app/api/v1/channels/templates/route";
import { loadAuthUser, activeOrganizationWithoutGate, resolveActiveOrg } from "@/lib/auth/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { AuthUser, Role } from "@/lib/auth/types";

vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(),
  resolveActiveOrg: vi.fn(),
  activeOrganizationWithoutGate: vi.fn(),

  isMfaOutstanding: vi.fn(async () => false),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: () => false,
  hashEmail: (e: string) => e,
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/channels/meta/session", () => ({
  metaSessionForOrg: vi.fn(async () => ({ wabaId: "WABA-2328", phoneNumberId: "PN-2328" })),
}));

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";

const FIXTURE = JSON.parse(
  readFileSync("tests/fixtures/meta/message-templates.json", "utf8"),
) as { data: Array<{ name: string; language: string; status: string; category: string; components: unknown[] }> };

const ROWS = [
  ...FIXTURE.data
    .filter((t) => t.status === "APPROVED")
    .slice(0, 2)
    .map((t) => ({
      name: t.name,
      language: t.language,
      status: t.status,
      category: t.category,
      rejected_reason: null,
      quality_score: "GREEN",
      parameter_format: "POSITIONAL",
      contract_hash: "hash-2328",
      components: t.components,
      synced_at: "2026-10-01T00:00:00.000Z",
      saved_values: {},
    })),
  {
    name: "pedido_em_revisao_v1",
    language: "pt_BR",
    status: "PENDING",
    category: "UTILITY",
    rejected_reason: null,
    quality_score: null,
    parameter_format: "POSITIONAL",
    contract_hash: "hash-2328-pending",
    components: [{ type: "BODY", text: "Ainda em revisão na plataforma." }],
    synced_at: "2026-10-01T00:00:00.000Z",
    saved_values: {},
  },
];


function chainMirror() {
  const target: Record<string, unknown> = {};
  const encadear = () => target;
  target.select = encadear;
  target.eq = encadear;
  target.order = encadear;
  target.limit = encadear;
  Object.defineProperty(target, "then", {
    configurable: true,
    value: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve({ data: ROWS, error: null }).then(resolve, reject),
  });
  return target;
}


function customerUser(role: Role | null) {
  return {
    auth: {
      getUser: async () =>
        role ? { data: { user: { id: USER_ID } }, error: null } : { data: { user: null }, error: null },
    },
    from: () => ({}) as never,
    rpc: async (fn: string) =>
      fn === "fn_user_role_in_org" ? { data: role, error: null } : { data: null, error: null },
  };
}


function session(role: Role | null) {
  const user: AuthUser | null = role
    ? {
        id: USER_ID,
        email: "atendente@example.com",
        full_name: null,
        avatar_url: null,
        is_platform_admin: false,
        idioma: "en" as const,
        organizations: [{ organization_id: ORG_ID, organization_name: "Conta 2328", role }],
      }
    : null;
  vi.mocked(loadAuthUser).mockResolvedValue(user);
  vi.mocked(resolveActiveOrg).mockResolvedValue(role ? { orgId: ORG_ID, name: "Conta 2328", role } : null);
  vi.mocked(activeOrganizationWithoutGate).mockResolvedValue(
    role ? { orgId: ORG_ID, name: "Conta 2328", role, org_status: "active" } : null,
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  vi.mocked(createClient).mockResolvedValue(customerUser(role) as any);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  vi.mocked(createAdminClient).mockReturnValue({ from: () => chainMirror() } as any);
}

const req = (method?: string, body?: unknown) =>
  new NextRequest("http://localhost/api/v1/channels/templates", {
    method: method ?? "GET",
    body: body === undefined ? undefined : JSON.stringify(body),
  });


async function measure(roleLocal: Role): Promise<{ status: number; corpo: string }> {
  session(roleLocal);
  const response = await GET();
  return { status: response.status, corpo: await response.text() };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/v1/channels/templates — same account, different role", () => {
  it("agent receives the complete list: the approved selector is not born empty", async () => {
    const { status, corpo: bodyLocal } = await measure("agent");
    console.info(`AGENT → GET /api/v1/channels/templates → ${status} ${bodyLocal}`);

    expect(status).toBe(200);
    const { data } = JSON.parse(bodyLocal) as {
      data: { waba: string | null; templates: Array<{ name: string; status: string; components: unknown[] }> };
    };

    const approved = data.templates.filter((t) => t.status?.toUpperCase() === "APPROVED");
    expect(approved.length).toBeGreaterThan(0);

    expect(approved[0]!.components.length).toBeGreaterThan(0);

    expect(data.templates.some((t) => t.name === "pedido_em_revisao_v1")).toBe(true);
    expect(approved.some((t) => t.name === "pedido_em_revisao_v1")).toBe(false);
    expect(data.waba).toBe("WABA-2328");
  });

  it("admin of the SAME account receives the SAME list", async () => {
    const { status, corpo: bodyLocal } = await measure("admin");
    console.info(`ADMIN → GET /api/v1/channels/templates → ${status} ${bodyLocal}`);

    expect(status).toBe(200);
    const { data } = JSON.parse(bodyLocal) as { data: { templates: Array<{ name: string }> } };
    expect(data.templates.map((t) => t.name)).toContain("pedido_em_revisao_v1");
  });

  it("viewer remains barred: the minimum reader in this list is agent", async () => {
    const { status, corpo: bodyLocal } = await measure("viewer");
    console.info(`VIEWER → GET /api/v1/channels/templates → ${status} ${bodyLocal}`);

    expect(status).toBe(403);
    expect(JSON.parse(bodyLocal)).toMatchObject({ error: { code: "forbidden_role" } });
  });
});

describe("writing continues by admin", () => {
  it("agent does not synchronize models (POST 403)", async () => {
    session("agent");
    const response = await POST(req("POST"));
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "forbidden_role" } });
  });

  it("agent does not write media link to model (PATCH 403)", async () => {
    session("agent");
    const response = await PATCH(
      req("PATCH", { name: "hello_world", language: "en_US", values: { "1": "https://x/y.png" } }),
    );
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ error: { code: "forbidden_role" } });
  });
});
