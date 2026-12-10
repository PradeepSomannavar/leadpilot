import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { headers } from "next/headers";
import { toast } from "sonner";

import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import {
  CODIGO_ORG_DIVERGENTE,
  HEADER_ORG_DA_ABA,
  setTabOrganization,
} from "@/lib/auth/tab-organization";
import { requireRole } from "@/lib/auth/require-role";
import { loadAuthUser, activeOrganizationWithoutGate } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import type { AuthUser, Role } from "@/lib/auth/types";

vi.mock("next/headers", () => ({ headers: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({
  isMfaOutstanding: vi.fn(async () => false),
  loadAuthUser: vi.fn(),
  activeOrganizationWithoutGate: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("sonner", () => ({ toast: { warning: vi.fn(), info: vi.fn(), error: vi.fn() } }));


const ORG_OF_TAB = "org-A";
const ORG_OF_COOKIE = "org-B";

const user = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "user@example.com",
  full_name: null,
  avatar_url: null,
  is_platform_admin: false,
  platform_admin_scope: null,
  idioma: "en" as const,
  organizations: [
    { organization_id: ORG_OF_TAB, organization_name: "A", role: "admin" as Role, org_status: "active" },
    { organization_id: ORG_OF_COOKIE, organization_name: "B", role: "admin" as Role, org_status: "active" },
  ],
} as unknown as AuthUser;


function request(opts: { cookie: string | null; aba?: string | null }) {
  vi.mocked(activeOrganizationWithoutGate).mockResolvedValue(
    opts.cookie
      ? {
          orgId: opts.cookie,
          name: opts.cookie === ORG_OF_COOKIE ? "B" : "A",
          role: "admin",
          org_status: "active",
        }
      : null,
  );
  vi.mocked(headers).mockResolvedValue({
    get: (key: string) =>
      key === HEADER_ORG_DA_ABA && opts.aba ? opts.aba : null,
  } as never);
}

function answer(status: number, bodyLocal: unknown): Response {
  return new Response(JSON.stringify(bodyLocal), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  setTabOrganization({ orgId: ORG_OF_TAB, nome: "A", idioma: "en" });
  vi.mocked(loadAuthUser).mockResolvedValue(user);
  vi.mocked(createClient).mockResolvedValue({
    rpc: vi.fn(async () => ({ data: "admin", error: null })),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);
});

afterEach(() => {
  setTabOrganization(null);
  vi.unstubAllGlobals();
});

describe("apiClient — the tab declares its own organization in writing", () => {
  it("stamps the X-Org-Da-Aba header in every mutation", async () => {
    const fetcher = vi.fn(async (url: string, initLocal?: RequestInit) => answer(200, { ok: true }));
    vi.stubGlobal("fetch", fetcher);

    await apiClient.post("/api/v1/contatos", { nome: "Ana" });

    const init = fetcher.mock.calls[0]![1]!;
    expect((init.headers as Record<string, string>)[HEADER_ORG_DA_ABA]).toBe(ORG_OF_TAB);
  });

  it("reading does not load the header — refusal is about writing", async () => {
    const fetcher = vi.fn(async (url: string, initLocal?: RequestInit) => answer(200, { ok: true }));
    vi.stubGlobal("fetch", fetcher);

    await apiClient.get("/api/v1/contatos");

    const init = fetcher.mock.calls[0]![1]!;
    expect((init.headers as Record<string, string>)[HEADER_ORG_DA_ABA]).toBeUndefined();
  });

  it("the server's refusal becomes the SAME warning as the reading (#2335, half 1)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        answer(409, {
          error: {
            code: CODIGO_ORG_DIVERGENTE,
            message: "This tab is on a different organization than the session. Reload?",
            details: { organization_id: ORG_OF_COOKIE, organization_name: "B" },
          },
        }),
      ),
    );

    await expect(apiClient.post("/api/v1/contatos", { nome: "Ana" })).rejects.toBeInstanceOf(
      ApiError,
    );

    expect(toast.warning).toHaveBeenCalledOnce();
    const [message] = vi.mocked(toast.warning).mock.calls[0]!;
    expect(message).toContain("This tab is on a different organization than the session.");
    expect(message).toContain("(A → B)");
    const options = vi.mocked(toast.warning).mock.calls[0]![1] as { action: { label: string } };
    expect(options.action.label).toBe("Reload");
  });
});

describe("requireRole — single gate refuses divergence", () => {
  it("409 org_divergent when the tab is in another cookie organization", async () => {
    request({ cookie: ORG_OF_COOKIE, aba: ORG_OF_TAB });

    const res = await requireRole("viewer", { requestId: "req-1" });

    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.response.status).toBe(409);
    const body = await res.response.json();
    expect(body.error.code).toBe(CODIGO_ORG_DIVERGENTE);

    expect(body.error.details).toEqual({ organization_id: ORG_OF_COOKIE, organization_name: "B" });
  });

  it("tab and cookie in the same organization continues to pass", async () => {
    request({ cookie: ORG_OF_COOKIE, aba: ORG_OF_COOKIE });

    const res = await requireRole("viewer");

    expect(res.ok).toBe(true);
  });

  it("without header (reading, or who doesn't use apiClient) nothing changes", async () => {
    request({ cookie: ORG_OF_COOKIE, aba: null });

    const res = await requireRole("viewer");

    expect(res.ok).toBe(true);
  });

  it("with organizationId (org of RESOURCE) the ruler continues to be the cookie", async () => {


    request({ cookie: ORG_OF_COOKIE, aba: ORG_OF_COOKIE });

    const res = await requireRole("viewer", { organizationId: ORG_OF_TAB });

    expect(res.ok).toBe(true);
  });
});

describe("requireRole — the header only REFUSES, never chooses the organization", () => {
  function rpcEspiao() {
    const rpc = vi.fn(async () => ({ data: "admin", error: null }));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.mocked(createClient).mockResolvedValue({ rpc } as any);
    return rpc;
  }

  it("header with organization the person is NOT a member of → 409, role never resolved", async () => {
    const rpc = rpcEspiao();
    request({ cookie: ORG_OF_COOKIE, aba: "org-alheia" });

    const res = await requireRole("viewer");

    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.response.status).toBe(409);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("member of both, header in one and cookie in the other → 409, and the role is never read in the header org", async () => {
    const rpc = rpcEspiao();
    request({ cookie: ORG_OF_COOKIE, aba: ORG_OF_TAB });

    const res = await requireRole("viewer");

    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("unreachable");
    expect(res.response.status).toBe(409);
    expect(rpc).not.toHaveBeenCalledWith("fn_user_role_in_org", { p_org: ORG_OF_TAB });
  });

  it("headers() launching (outside of request) does not reject anything", async () => {
    request({ cookie: ORG_OF_COOKIE });
    vi.mocked(headers).mockRejectedValue(new Error("fora de requisição"));

    const res = await requireRole("viewer");

    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("unreachable");
    expect(res.org.orgId).toBe(ORG_OF_COOKIE);
  });
});
