import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  role: vi.fn(),
  emitir: vi.fn(),
  warn: vi.fn(),
  admin: null as unknown,
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.role }));
vi.mock("@/lib/audit", () => ({ isServiceRoleConfigured: () => true, audit: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.admin }));
vi.mock("@/lib/team/invitations", () => ({ issueInvitation: h.emitir }));
vi.mock("@/lib/auth/issue-invite", () => ({ issueInvite: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { warn: h.warn, info: vi.fn(), error: vi.fn() } }));

import { POST } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";

function adminWith(o: {
  membros: Array<{ user_id: string; provisional_until_handover: boolean }>;
  limite: number | null;
  erroDoLimite?: boolean;
}) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    is: async () => ({ data: o.membros, error: null }),
  };
  return {
    from: () => chain,
    rpc: vi.fn(async () =>
      o.erroDoLimite
        ? { data: null, error: { code: "42883", message: "function does not exist" } }
        : { data: o.limite, error: null },
    ),
    auth: {
      admin: { getUserById: vi.fn(async (id: string) => ({ data: { user: { email: `${id}@x.test` } } })) },
    },
  };
}

const request = () =>
  new NextRequest("http://localhost/api/v1/team/invite", {
    method: "POST",
    body: JSON.stringify({ invitations: [{ email: "nova@x.test", role: "agent" }] }),
  });

const TWO_ACTIVE = [
  { user_id: "u1", provisional_until_handover: false },
  { user_id: "u2", provisional_until_handover: false },
];

beforeEach(() => {
  vi.clearAllMocks();
  h.role.mockResolvedValue({
    ok: true,
    user: { id: "admin", email: "admin@x.test", full_name: "Admin", idioma: "pt-BR" },
    org: { orgId: ORG, name: "Business" },
  });
  h.emitir.mockResolvedValue({
    convite: { id: "conv-1", expires_at: "2026-10-01T00:00:00Z" },
    accept_url: "http://localhost/team/accept-invite/x",
    email_dispatched: true,
  });
});

describe("invitations and the plan member limit", () => {
  it("⭐ a full plan returns 409 plan_limit_reached with the limit and sends no invitation", async () => {
    h.admin = adminWith({ membros: TWO_ACTIVE, limite: 2 });
    const res = await POST(request());
    const body = await res.json();
    expect(res.status).toBe(409);
    expect(body.error.code).toBe("plan_limit_reached");
    expect(body.error.message).toContain("Your plan allows 2 people and all seats are taken.");
    expect(body.error.details).toEqual({ recurso: "assentos", limite: 2 });
    expect(h.emitir).not.toHaveBeenCalled();
  });

  it("sends the invitation when a seat is available (positive control)", async () => {
    h.admin = adminWith({ membros: TWO_ACTIVE, limite: 3 });
    expect((await POST(request())).status).toBe(201);
    expect(h.emitir).toHaveBeenCalledTimes(1);
  });

  it("sends the invitation without a limit (billing disabled or exempt organization)", async () => {
    h.admin = adminWith({ membros: TWO_ACTIVE, limite: null });
    expect((await POST(request())).status).toBe(201);
  });

  it("the provisional handover member does not occupy a seat — counting follows the trigger", async () => {
    h.admin = adminWith({
      membros: [TWO_ACTIVE[0]!, { user_id: "prov", provisional_until_handover: true }],
      limite: 2,
    });
    expect((await POST(request())).status).toBe(201);
  });

  it("a failed limit read still SENDS the invitation and logs the cause (acceptance remains guarded)", async () => {
    h.admin = adminWith({ membros: TWO_ACTIVE, limite: null, erroDoLimite: true });
    expect((await POST(request())).status).toBe(201);
    expect(h.warn).toHaveBeenCalledWith(
      expect.stringContaining("limite do plano"),
      expect.objectContaining({ causa: expect.stringContaining("42883") }),
    );
  });
});
