import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** The audit event — explicit type so `mock.calls[0]![0]` is not `never`. */
type AuditEvent = {
  action: string;
  actorUserId?: string;
  organizationId?: string;
  metadata?: Record<string, unknown>;
};

const h = vi.hoisted(() => ({
  role: vi.fn(),
  audit: vi.fn(async (_e: AuditEvent) => undefined),
  admin: null as unknown,
  sendEmail: vi.fn(),
  lerLimite: vi.fn(async () => null as number | null),
  traduzirLimite: vi.fn(() => null as null | { code: string; message: string; details: unknown }),
  logErro: vi.fn(),
  logWarn: vi.fn(),
  rate: vi.fn(async () => ({ allowed: true, count: 1, limit: 10 })),
  /** SESSION client: the route must not touch it — creating a user is not signing in. */
  createSessionClient: vi.fn(),
}));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.role }));
vi.mock("@/lib/audit", () => ({
  isServiceRoleConfigured: () => true,
  audit: h.audit,
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.admin }));
vi.mock("@/lib/email/router", () => ({ sendEmail: h.sendEmail }));
vi.mock("@/lib/billing/limits", () => ({
  readPlanLimit: h.lerLimite,
  limitMessage: (resource: string, limit: number) => `Limite de ${resource} (${limit}) atingido.`,
  translatePlanLimit: h.traduzirLimite,
}));
vi.mock("@/lib/auth/short-lived-cache", () => ({ invalidateUser: vi.fn() }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: h.rate }));
vi.mock("@/lib/supabase/server", () => ({ createClient: h.createSessionClient }));
vi.mock("@/lib/logger", () => ({
  logger: { error: h.logErro, warn: h.logWarn, info: vi.fn() },
}));

import { POST } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const ADMIN_ID = "22222222-2222-4222-8222-222222222222";
const NEW_ID = "33333333-3333-4333-8333-333333333333";
/** The shape of the password the server generates: three groups of 4, without 0/O/1/l/I. */
const PASSWORD_SHAPE = /^[A-HJ-NP-Za-hj-km-np-z2-9]{4}-[A-HJ-NP-Za-hj-km-np-z2-9]{4}-[A-HJ-NP-Za-hj-km-np-z2-9]{4}$/;

function adminSession(extra: Record<string, unknown> = {}) {
  h.role.mockResolvedValue({
    ok: true,
    user: { id: ADMIN_ID, email: "admin@empresa.test", idioma: "pt-BR", full_name: "Admin", ...extra },
    org: { orgId: ORG, name: "Business", role: "admin", org_status: "active" },
  });
}

interface Scenario {
  /** How many companies the installation has (default 1). */
  empresas?: number;
  membros?: Array<{ user_id: string; provisional_until_handover: boolean }>;
  erroMembros?: { message: string } | null;
  erroCria?: { message: string; status?: number; code?: string } | null;
  erroVinculo?: { message: string; code?: string } | null;
}

function adminFake(o: Scenario = {}) {
  const insercao: { payload?: Record<string, unknown> } = {};
  const createUser = vi.fn(async () =>
    o.erroCria
      ? { data: { user: null }, error: o.erroCria }
      : { data: { user: { id: NEW_ID, email: "novo@empresa.test" } }, error: null },
  );
  const deleteUser = vi.fn(async () => ({ data: null, error: null }));
  const vinculo = {
    data: o.erroVinculo ? null : { id: "vinculo-1" },
    error: o.erroVinculo ?? null,
  };
  const tables: string[] = [];
  const chain = {
    select: () => chain,
    eq: () => chain,
    is: async () => ({ data: o.membros ?? [], error: o.erroMembros ?? null }),
    insert: (payload: Record<string, unknown>) => {
      insercao.payload = payload;
      return chain;
    },
    single: async () => vinculo,
  };
  const count = {
    select: async () => ({ count: o.empresas ?? 1, error: null }),
  };
  return {
    from: (table: string) => {
      tables.push(table);
      return table === "organizations" ? count : chain;
    },
    auth: { admin: { createUser, deleteUser } },
    insercao,
    tabelas: tables,
  };
}

const request = (body: Record<string, unknown> = {}) =>
  new NextRequest("http://localhost/api/v1/team/users", {
    method: "POST",
    body: JSON.stringify({
      full_name: "Pessoa Nova",
      email: "novo@empresa.test",
      role: "agent",
      ...body,
    }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  h.lerLimite.mockResolvedValue(null);
  h.traduzirLimite.mockReturnValue(null);
  h.admin = adminFake();
  adminSession();
});

describe("POST /api/v1/team/users — create without an invite (#3876)", () => {
  it("creates a confirmed account with the GENERATED password and returns it once without caching", async () => {
    const res = await POST(request());
    expect(res.status).toBe(201);
    expect(res.headers.get("Cache-Control")).toBe("no-store");

    const admin = h.admin as ReturnType<typeof adminFake>;
    expect(admin.auth.admin.createUser).toHaveBeenCalledWith({
      email: "novo@empresa.test",
      password: expect.stringMatching(PASSWORD_SHAPE),
      email_confirm: true,
      user_metadata: { full_name: "Pessoa Nova" },
    });
    const createdPassword = (admin.auth.admin.createUser.mock.calls[0] as unknown as [{ password: string }])[0]
      .password;

    const body = await res.json();
    expect(body.data).toMatchObject({
      user_id: NEW_ID,
      email: "novo@empresa.test",
      role: "agent",
      deve_trocar_senha: true,
      senha_provisoria: createdPassword,
    });
  });

  it("two creations do not repeat the password", async () => {
    await POST(request());
    await POST(request());
    const admin = h.admin as ReturnType<typeof adminFake>;
    const passwords = (admin.auth.admin.createUser.mock.calls as unknown as Array<[{ password: string }]>).map(
      (c) => c[0].password,
    );
    expect(passwords).toHaveLength(2);
    expect(passwords[0]).not.toBe(passwords[1]);
  });

  it("does not touch anyone's session: creating a user is not signing in", async () => {
    await POST(request());
    expect(h.createSessionClient).not.toHaveBeenCalled();
    const admin = h.admin as ReturnType<typeof adminFake>;
    // Only the company count and the membership: neither `team_invites` (invite) nor
    // session table.
    expect([...new Set(admin.tabelas)].sort()).toEqual(["organizations", "user_organizations"]);
  });

  it("does NOT send an email — the whole slice exists so it does not depend on SMTP", async () => {
    const res = await POST(request());
    expect(res.status).toBe(201);
    expect(h.sendEmail).not.toHaveBeenCalled();
    const body = await res.json();
    // No `accept_url`/`email_dispatched`: there is no invite, there is an account.
    expect(JSON.stringify(body)).not.toContain("accept_url");
    expect(JSON.stringify(body)).not.toContain("email_dispatched");
  });

  it("audits member.created without the password in metadata", async () => {
    await POST(request());
    expect(h.audit).toHaveBeenCalledTimes(1);
    const entrada = h.audit.mock.calls[0]![0];
    expect(entrada.action).toBe("member.created");
    expect(entrada.actorUserId).toBe(ADMIN_ID);
    expect(entrada.organizationId).toBe(ORG);
    expect(entrada.metadata).toMatchObject({
      target_user_id: NEW_ID,
      email: "novo@empresa.test",
      role: "agent",
      senha_provisoria: true,
    });
    // The trail answers "who created whom" — it never keeps a credential.
    const admin = h.admin as ReturnType<typeof adminFake>;
    const createdPassword = (admin.auth.admin.createUser.mock.calls[0] as unknown as [{ password: string }])[0]
      .password;
    expect(JSON.stringify(entrada.metadata)).not.toContain(createdPassword);
    expect(JSON.stringify(h.logWarn.mock.calls)).not.toContain(createdPassword);
    expect(JSON.stringify(h.logErro.mock.calls)).not.toContain(createdPassword);
  });

  it("password in the body is refused (422), not used: the administrator does not choose the password", async () => {
    const res = await POST(request({ password: "Escolhida#2026", password_confirm: "Escolhida#2026" }));
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.code).toBe("validation_error");
    const admin = h.admin as ReturnType<typeof adminFake>;
    expect(admin.auth.admin.createUser).not.toHaveBeenCalled();
  });

  describe("alcance (doc 310 A)", () => {
    it("a company admin in an installation with SEVERAL companies is refused — the way is the invite", async () => {
      h.admin = adminFake({ empresas: 2 });
      const res = await POST(request());
      expect(res.status).toBe(403);
      const body = await res.json();
      expect(body.error.code).toBe("invite_required");
      const admin = h.admin as ReturnType<typeof adminFake>;
      expect(admin.auth.admin.createUser).not.toHaveBeenCalled();
      // The scope refusal does not spend an attempt from the limit.
      expect(h.rate).not.toHaveBeenCalled();
    });

    it("the installation owner (full platform admin) creates even with several companies", async () => {
      adminSession({ is_platform_admin: true, platform_admin_scope: "full" });
      h.admin = adminFake({ empresas: 5 });
      const res = await POST(request());
      expect(res.status).toBe(201);
    });

    it("a read-only platform admin does NOT count as the installation owner", async () => {
      adminSession({ is_platform_admin: true, platform_admin_scope: "support_readonly" });
      h.admin = adminFake({ empresas: 2 });
      const res = await POST(request());
      expect(res.status).toBe(403);
    });

    it("fails closed when counting companies fails", async () => {
      const admin = adminFake();
      const from = admin.from;
      admin.from = (table: string) =>
        table === "organizations"
          ? ({ select: async () => ({ count: null, error: { code: "XX000" } }) } as never)
          : from(table);
      h.admin = admin;
      const res = await POST(request());
      expect(res.status).toBe(403);
      expect(admin.auth.admin.createUser).not.toHaveBeenCalled();
    });
  });

  it("rate limit: 429 with Retry-After without creating an account", async () => {
    h.rate.mockResolvedValueOnce({ allowed: false, count: 11, limit: 10 });
    const res = await POST(request());
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("3600");
    const body = await res.json();
    expect(body.error.code).toBe("rate_limited");
    expect(h.rate).toHaveBeenCalledWith(`equipe:criar-com-senha:${ORG}`, 10, 3600);
    const admin = h.admin as ReturnType<typeof adminFake>;
    expect(admin.auth.admin.createUser).not.toHaveBeenCalled();
  });

  it("the membership is born marked, with role, interface and the admin's authorship", async () => {
    const res = await POST(request({ interface_settings: { preset: "simplificada" }, role: "manager" }));
    expect(res.status).toBe(201);
    const admin = h.admin as ReturnType<typeof adminFake>;
    expect(admin.insercao.payload).toMatchObject({
      organization_id: ORG,
      user_id: NEW_ID,
      role: "manager",
      interface_settings: { preset: "simplificada" },
      invited_by: ADMIN_ID,
      senha_provisoria: true,
    });
    // `accepted_at` filled in: the person is already a member — the invite acceptance is
    // what marks that on the other path, and here there is no invite.
    expect(admin.insercao.payload?.accepted_at).toEqual(expect.any(String));
  });

  it("refuses whoever is not an admin (the authorization is requireRole's, not the UI's)", async () => {
    h.role.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: { code: "forbidden_role" } }), { status: 403 }),
    });
    const res = await POST(request());
    expect(res.status).toBe(403);
    const admin = h.admin as ReturnType<typeof adminFake>;
    expect(admin.auth.admin.createUser).not.toHaveBeenCalled();
  });

  it("creation refusal: the response is the same whatever the reason", async () => {
    h.admin = adminFake({ erroCria: { message: "A user with this email address has already been registered", status: 422 } });
    const exists = await POST(request());
    const existsBody = await exists.json();

    h.admin = adminFake({ erroCria: { message: "Database error creating new user", status: 500 } });
    const failure = await POST(request());
    const failureBody = await failure.json();

    expect(exists.status).toBe(failure.status);
    expect(existsBody.error).toEqual(failureBody.error);
    expect(existsBody.error.code).toBe("user_not_created");
    expect(JSON.stringify(existsBody)).not.toMatch(
      /already (?:registered|exists|has an account)|e-?mail already/i,
    );

    // The real reason stays in the log and in the installation owner's audit.
    const refusals = h.audit.mock.calls.map((c) => c[0]).filter((e) => e.action === "member.create_refused");
    expect(refusals).toHaveLength(2);
    expect(refusals[0]).toMatchObject({ organizationId: null, metadata: { motivo: "email_ja_tem_conta" } });
    expect(refusals[1]).toMatchObject({ organizationId: null, metadata: { motivo: "gotrue_recusou" } });
  });

  it("the admin's own email is 409 before any call to GoTrue", async () => {
    const res = await POST(request({ email: "admin@empresa.test" }));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("email_already_registered");
    const admin = h.admin as ReturnType<typeof adminFake>;
    expect(admin.auth.admin.createUser).not.toHaveBeenCalled();
  });

  it("a full plan rejects the request BEFORE creating the account", async () => {
    h.admin = adminFake({
      membros: [
        { user_id: "u1", provisional_until_handover: false },
        { user_id: "u2", provisional_until_handover: false },
      ],
    });
    h.lerLimite.mockResolvedValue(2);
    const res = await POST(request());
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("plan_limit_reached");
    const admin = h.admin as ReturnType<typeof adminFake>;
    expect(admin.auth.admin.createUser).not.toHaveBeenCalled();
  });

  it("a refused membership deletes the created account — no orphaned login", async () => {
    h.admin = adminFake({ erroVinculo: { message: "boom", code: "XX000" } });
    const res = await POST(request());
    expect(res.status).toBe(500);
    const admin = h.admin as ReturnType<typeof adminFake>;
    expect(admin.auth.admin.deleteUser).toHaveBeenCalledWith(NEW_ID);
    // And the success trail does NOT run for a creation that did not happen.
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("a membership refused by the seat ceiling (PT402) returns 409 and compensates", async () => {
    h.admin = adminFake({ erroVinculo: { message: "assentos", code: "PT402" } });
    h.traduzirLimite.mockReturnValue({
      code: "plan_limit_reached",
      message: "Limite de assentos atingido.",
      details: { recurso: "assentos", limite: 3 },
    });
    const res = await POST(request());
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("plan_limit_reached");
    const admin = h.admin as ReturnType<typeof adminFake>;
    expect(admin.auth.admin.deleteUser).toHaveBeenCalledWith(NEW_ID);
  });
});
