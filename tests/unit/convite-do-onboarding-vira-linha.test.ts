import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ORG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER = "11111111-1111-4111-8111-111111111111";
const EMAIL = "atendente@exemplo.invalid";

type Row = Record<string, unknown>;

const state = vi.hoisted(() => ({
  team_invites: [] as Row[],
  organizations: [] as Row[],
  inserts: 0,
  emailOk: false,
  serviceRole: true,
  orgDoOnboarding: { orgId: "", name: "Empresa do Onboarding", role: "admin" },
  orgDaLeitura: { orgId: "", name: "Empresa do Onboarding", role: "admin" },
  rpcs: [] as string[],
}));

const USER_DO_DUBL = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "dono@qa.local",
  full_name: "Dona",
  organizations: [],
  support: null,
  idioma: "pt-BR",
};

vi.mock("next/navigation", () => ({
  redirect: (destination: string) => {
    throw new Error(`REDIRECT:${destination}`);
  },
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ set: () => undefined }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/audit", () => ({
  audit: async () => undefined,
  isServiceRoleConfigured: () => state.serviceRole,
}));
vi.mock("@/lib/branding/exit", () => ({
  OUTPUT_NEUTRALS: { texto: "#111111", suave: "#666666", fundo: "#f5f5f5", linha: "#dddddd" },
  outputBranding: async () => ({
    nome: "Branding",
    logoUrl: null,
    accent: "#506d48",
    accentFg: "#ffffff",
    origens: { nome: "padrao", cor: "padrao" },
  }),
}));
vi.mock("@/lib/email/roteador", () => ({
  sendEmail: async () =>
    state.emailOk ? { ok: true, via: "smtp" } : { ok: false, error: "not_configured" },
}));
vi.mock("@/lib/supabase/cookie-secure", () => ({ cookieSecure: () => false }));
vi.mock("@/lib/auth/short-lived-cache", () => ({
  invalidateOrganization: () => undefined,
  invalidateUser: () => undefined,
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => customerFalse() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => customerFalse() }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: async () => USER_DO_DUBL,
  resolveActiveOrg: async () => state.orgDoOnboarding,
}));
vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({ ok: true, user: USER_DO_DUBL, org: state.orgDaLeitura }),
}));

interface Query {
  table: string;
  op: "select" | "insert" | "update" | "delete" | null;
  filtros: Array<[string, unknown]>;
  payload: Row | null;
}

function customerFalse() {
  const open = (table: string) => {
    const q: Query = { table, op: null, filtros: [], payload: null };
    const rowsOf = (): Row[] => {
      if (table === "team_invites") return state.team_invites;
      if (table === "organizations") return state.organizations;
      return [];
    };
    const home = (l: Row) => q.filtros.every(([column, value]) => l[column] === value);

    const run = (): { data: unknown; error: unknown } => {
      const rows = rowsOf();
      if (q.op === "insert") {
        state.inserts += 1;
        if (table === "team_invites") {
          const newValue = q.payload as Row;
          const pendingIgual = rows.some(
            (l) =>
              l.organization_id === newValue.organization_id &&
              String(l.email).toLowerCase() === String(newValue.email).toLowerCase() &&
              l.accepted_at == null &&
              l.revoked_at == null,
          );
          if (pendingIgual) {
            throw new Error(
              'duplicate key value violates unique constraint "team_invites_um_pendente_por_email_idx"',
            );
          }
          const now = new Date().toISOString();
          const row: Row = {
            created_at: now,
            last_sent_at: now,
            resend_count: 0,
            email_dispatched: false,
            accepted_at: null,
            accepted_by: null,
            revoked_at: null,
            revoked_by: null,
            ...newValue,
          };
          rows.push(row);
          return { data: [row], error: null };
        }
        const row = { ...(q.payload as Row) };
        rows.push(row);
        return { data: [row], error: null };
      }
      if (q.op === "update") {
        const target = rows.filter(home);
        for (const l of target) Object.assign(l, q.payload);
        return { data: target, error: null };
      }
      if (q.op === "delete") {
        const target = rows.filter(home);
        for (const l of target) {
          const i = rows.indexOf(l);
          if (i >= 0) rows.splice(i, 1);
        }
        return { data: target, error: null };
      }
      return { data: rows.filter(home), error: null };
    };

    const b: Record<string, unknown> = {
      select: () => {
        if (q.op === null) q.op = "select";
        return b;
      },
      insert: (payload: Row) => {
        q.op = "insert";
        q.payload = payload;
        return b;
      },
      update: (payload: Row) => {
        q.op = "update";
        q.payload = payload;
        return b;
      },
      delete: () => {
        q.op = "delete";
        return b;
      },
      eq: (column: string, value: unknown) => {
        q.filtros.push([column, value]);
        return b;
      },
      is: (column: string, value: unknown) => {
        q.filtros.push([column, value]);
        return b;
      },
      order: () => b,
      limit: () => b,
      maybeSingle: async () => {
        const r = run();
        return { data: (r.data as Row[])[0] ?? null, error: r.error };
      },
      single: async () => {
        const r = run();
        return { data: (r.data as Row[])[0] ?? null, error: r.error };
      },
      then: (ok: (v: unknown) => unknown, inValue?: (e: unknown) => unknown) =>
        Promise.resolve(run()).then(ok, inValue),
    };
    return b;
  };

  return {
    from: open,
    rpc: async (name: string) => {
      state.rpcs.push(name);
      if (name === "fn_accept_team_invite") {
        return { data: { id: "membership-1", changed: true }, error: null };
      }

      return { data: null, error: null };
    },
    auth: {
      admin: {
        getUserById: async (id: string) => ({ data: { user: { email: `${id}@membro.test` } } }),
      },
    },
  } as never;
}

import { sendOnboardingInvites } from "@/app/actions/onboarding/sendOnboardingInvites";
import { GET as listarConvites } from "@/app/api/v1/team/invites/route";
import { POST as revogarConvite } from "@/app/api/v1/team/invites/[id]/revoke/route";
import { POST as convidarPelaAbaMembros } from "@/app/api/v1/team/invite/route";
import { applyInvitation } from "@/lib/auth/apply-invitation";
import { verifyInviteToken } from "@/lib/auth/invite-token";


async function inviteInOnboarding(payload: {
  invitations: { email: string; role: "viewer" | "agent" | "manager" | "admin" }[];
  skip?: boolean;
}) {
  try {
    return await sendOnboardingInvites(payload);
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("REDIRECT:")) return undefined;
    throw err;
  }
}


async function tabMembers(): Promise<
  Array<{ id: string; email: string; role: string; status: string; accept_url: string | null }>
> {
  const response = await listarConvites(new NextRequest("http://localhost/api/v1/team/invites"));
  const body = (await response.json()) as { data: never[] };
  return body.data;
}

function tokenLink(acceptUrl: string): string {
  return acceptUrl.split("/team/accept-invite/")[1] ?? "";
}

beforeEach(() => {
  vi.clearAllMocks();
  state.team_invites = [];
  state.organizations = [{ id: ORG, onboarding_state: {}, onboarded_at: null }];
  state.inserts = 0;
  state.emailOk = false;
  state.serviceRole = true;
  state.orgDoOnboarding = { orgId: ORG, name: "Empresa do Onboarding", role: "admin" };
  state.orgDaLeitura = { orgId: ORG, name: "Empresa do Onboarding", role: "admin" };
  state.rpcs = [];
});

describe("onboarding invitation becomes a line in team_invites", () => {
  it("⭐ invitation from step 6 saves the line and appears in the Members tab (the defect in #4055)", async () => {

    const r = await inviteInOnboarding({ invitations: [{ email: EMAIL, role: "agent" }] });

    expect(r).toEqual({
      ok: true,
      sent: 0,
      failed: 1,
      undelivered: [{ email: EMAIL, accept_url: expect.stringContaining("/team/accept-invite/") }],
    });


    expect(state.team_invites).toHaveLength(1);
    const row = state.team_invites[0]!;
    expect(row).toMatchObject({
      organization_id: ORG,
      email: EMAIL,
      role: "agent",
      invited_by: USER,
      email_dispatched: false,
    });
    expect(Date.parse(String(row.expires_at))).toBeGreaterThan(Date.now());



    const payload = verifyInviteToken(
      tokenLink((r?.ok ? r.undelivered?.[0]?.accept_url : "") ?? ""),
    );
    expect(payload).not.toBeNull();
    expect(payload?.invite_id).toBe(row.id);
    expect(payload?.email).toBe(EMAIL);
    expect(payload?.organization_id).toBe(ORG);
    expect(payload?.role).toBe("agent");


    const members = await tabMembers();
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({ id: row.id, email: EMAIL, role: "agent", status: "pendente" });
    expect(members[0]?.accept_url).toContain("/team/accept-invite/");
  });

  it("With the email configured, the invitation goes out and the line appears as sent", async () => {
    state.emailOk = true;

    await inviteInOnboarding({ invitations: [{ email: EMAIL, role: "manager" }] });

    expect(state.team_invites).toHaveLength(1);
    expect(state.team_invites[0]).toMatchObject({
      email: EMAIL,
      role: "manager",
      email_dispatched: true,
    });
    const members = await tabMembers();
    expect(members[0]?.status).toBe("pendente");
  });
});

describe("opposite side (a) — the invitation through the Members tab remains the same", () => {
  it("POST /api/v1/team/invite writes the line to the same canonical path", async () => {
    const response = await convidarPelaAbaMembros(
      new NextRequest("http://localhost/api/v1/team/invite", {
        method: "POST",
        body: JSON.stringify({ invitations: [{ email: EMAIL, role: "agent" }] }),
      }),
    );

    expect(response.status).toBe(201);
    expect(state.team_invites).toHaveLength(1);
    expect(state.team_invites[0]).toMatchObject({ email: EMAIL, role: "agent", invited_by: USER });
    expect((await tabMembers())[0]?.email).toBe(EMAIL);
  });
});

describe("opposite side (b) — the same email twice does not duplicate", () => {
  it("the second invite RENEWS the pending row (same id, resend_count 1)", async () => {
    await inviteInOnboarding({ invitations: [{ email: EMAIL, role: "agent" }] });
    const first = { ...state.team_invites[0]! };

    await inviteInOnboarding({ invitations: [{ email: EMAIL, role: "agent" }] });



    expect(state.team_invites).toHaveLength(1);
    expect(state.team_invites[0]?.id).toBe(first.id);
    expect(state.team_invites[0]?.resend_count).toBe(1);
    expect(state.inserts).toBe(1);
  });
});

describe("opposite side (c) — revoke works for onboarding invite", () => {
  it("the admin revokes it and the link is no longer valid", async () => {
    const r = await inviteInOnboarding({ invitations: [{ email: EMAIL, role: "agent" }] });
    const link = r?.ok ? (r.undelivered?.[0]?.accept_url ?? "") : "";
    const payload = verifyInviteToken(tokenLink(link));
    const row = state.team_invites[0]!;

    const response = await revogarConvite(
      new NextRequest(`http://localhost/api/v1/team/invites/${String(row.id)}/revoke`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: String(row.id) }) },
    );

    expect(response.status).toBe(200);
    expect(state.team_invites[0]?.revoked_at).not.toBeNull();


    if (!payload) throw new Error("o link do onboarding não decodificou");
    expect(await applyInvitation({ userId: USER, payload })).toEqual({
      ok: false,
      motivo: "invalid_or_expired",
    });
    expect(state.rpcs).not.toContain("fn_accept_team_invite");
  });
});

describe("opposite side (d) — accepting the onboarding invitation creates the member", () => {
  it("the onboarding token matches the line and closes the invitation as accepted", async () => {
    const r = await inviteInOnboarding({ invitations: [{ email: EMAIL, role: "agent" }] });
    const payload = verifyInviteToken(
      tokenLink((r?.ok ? r.undelivered?.[0]?.accept_url : "") ?? ""),
    );
    if (!payload) throw new Error("o link do onboarding não decodificou");

    expect(await applyInvitation({ userId: USER, payload })).toEqual({
      ok: true,
      membershipId: "membership-1",
      mudou: true,
    });

    expect(state.rpcs).toContain("fn_accept_team_invite");
    expect(state.team_invites[0]?.accepted_at).not.toBeNull();
    expect(state.team_invites[0]?.accepted_by).toBe(USER);

    expect((await tabMembers())[0]?.status).toBe("aceito");
  });
});

describe("opposite side (e) — other organization does not see the invitation", () => {
  it("manager from org B reads zero invitations from org A", async () => {
    await inviteInOnboarding({ invitations: [{ email: EMAIL, role: "agent" }] });
    state.orgDaLeitura = { orgId: OTHER_ORG, name: "Outra Empresa", role: "manager" };

    expect(await tabMembers()).toEqual([]);
  });
});

describe("opposite side (f) — skipped onboarding does not record anything", () => {
  it("Skipping step 6 does not create line or insert", async () => {
    await inviteInOnboarding({ invitations: [], skip: true });

    expect(state.team_invites).toEqual([]);
    expect(state.inserts).toBe(0);
  });
});

describe("opposite side (g) — invalid email remains declined", () => {
  it("address without domain returns invalid_input and does not record", async () => {
    const r = await inviteInOnboarding({
      invitations: [{ email: "atendente@", role: "agent" }],
    });

    expect(r?.ok).toBe(false);
    expect(r && !r.ok && r.error).toBe("invalid_input");
    expect(state.team_invites).toEqual([]);
    expect(state.inserts).toBe(0);
  });
});

describe("no service-role — degrades to token-only, like the canonical route", () => {
  it("the link is still valid and the Members tab is empty (nothing to list)", async () => {
    state.serviceRole = false;

    const r = await inviteInOnboarding({ invitations: [{ email: EMAIL, role: "agent" }] });

    expect(r?.ok).toBe(true);
    expect(r?.ok && r.undelivered?.[0]?.accept_url).toContain("/team/accept-invite/");
    expect(state.team_invites).toEqual([]);
  });
});
