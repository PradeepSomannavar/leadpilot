// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { listContactsHandler } from "@/app/api/v1/contacts/_handler";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";

vi.mock("@/lib/env", () => ({
  env: {
    NEXT_PUBLIC_SUPABASE_URL: "https://projeto.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-de-teste",
    SUPABASE_SERVER_URL: undefined,
    SUPABASE_SERVICE_ROLE_KEY: "service-role-de-teste",
    UPSTASH_REDIS_REST_URL: "https://redis.exemplo",
    UPSTASH_REDIS_REST_TOKEN: "token-de-teste",
    WAHA_API_BASE_URL: "https://waha.exemplo",
    WAHA_API_KEY: "chave-waha",
    INTERNAL_CRON_SECRET: "segredo-interno-de-teste-com-tamanho-suficiente",
    INTERNAL_SECRET: "",
  },
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/app/api/v1/contacts/_handler", () => ({ listContactsHandler: vi.fn() }));

function order(url: string): NextRequest {
  return new NextRequest(url, { headers: { "x-request-id": ID } });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: {
      id: USER_ID,
      email: "gerente@exemplo.com",
      idioma: "pt-BR",
      organizations: [{ organization_id: ORG_ID, organization_name: "Org", role: "manager" }],
    },
    org: { orgId: ORG_ID, name: "Org", role: "manager" },
  } as never);
  vi.mocked(createClient).mockResolvedValue({
    rpc: vi.fn(async () => ({ data: null, error: null })),
  } as never);
  vi.mocked(listContactsHandler).mockResolvedValue({
    contacts: [],
    cursor: null,
    has_more: false,
  } as never);
});

describe("JSON — GET /api/v1/health", () => {
  it("the hand-assembled response comes out with the request id, and status/body remain the same", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (entry: RequestInfo | URL) => {
        const url = String(entry);

        if (url.includes("/rest/v1/organizations")) return new Response("", { status: 401 });
        return Response.json([]);
      }),
    );
    const { GET } = await import("@/app/api/v1/health/route");

    const response = await GET(order("https://crm.exemplo/api/v1/health"));
    vi.unstubAllGlobals();

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Request-Id")).toBe(ID);

    expect((await response.json()).data.status).toBe("healthy");
  });
});

describe("hand-assembled error — POST /api/v1/admin/platform-admins", () => {
  it("the 405 takes the same request id, with Allow and body intact", async () => {
    const { POST } = await import("@/app/api/v1/admin/platform-admins/route");

    const response = await POST(order("https://crm.exemplo/api/v1/admin/platform-admins"));

    expect(response.status).toBe(405);
    expect(response.headers.get("X-Request-Id")).toBe(ID);
    expect(response.headers.get("Allow")).toBe("GET");
    expect(await response.json()).toMatchObject({ error: { code: "method_not_allowed" } });
  });
});

describe("export — GET /api/v1/contacts/export", () => {
  it("the file takes the id that was audited for that request", async () => {
    const { GET } = await import("@/app/api/v1/contacts/export/route");

    const response = await GET(order("https://crm.exemplo/api/v1/contacts/export?formato=csv"));

    expect(response.status).toBe(200);
    const idOfAnswer = response.headers.get("X-Request-Id");
    expect(idOfAnswer).toMatch(UUID);



    expect(audit).toHaveBeenCalledTimes(1);
    expect(vi.mocked(audit).mock.calls[0]![0]).toMatchObject({
      action: "contacts.exported",
      requestId: idOfAnswer,
    });

    expect(response.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(await response.text()).toContain("name,display_name,email,phone_number,cpf,birthdate,tags");
  });
});
