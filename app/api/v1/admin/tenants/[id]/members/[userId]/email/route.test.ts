import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const g = vi.hoisted(() => ({
  linhaDoAdmin: null as Record<string, unknown> | null,
  isMfaOutstanding: vi.fn(async () => false),
}));
vi.mock("next/navigation", () => ({
  redirect: (destino: string) => {
    throw new Error(`redirect:${destino}`);
  },
}));
vi.mock("@/lib/auth/server", () => ({ isMfaOutstandingStrict: g.isMfaOutstanding }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "11111111-1111-4111-8111-111111111111" } } }),
      mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: "aal1" } }) },
    },
    from: () => {
      const c: Record<string, unknown> = {};
      c.select = () => c;
      c.eq = () => c;
      c.is = () => c;
      c.maybeSingle = async () => ({ data: g.linhaDoAdmin, error: null });
      return c;
    },
  }),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  hashEmail: (e: string) => `h${e.length}`,
}));
vi.mock("@/lib/email/roteador", () => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/branding/saida", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  outputBranding: vi.fn(async () => ({
    nome: "Marca X",
    logoUrl: null,
    accent: "#123456",
    accentFg: "#ffffff",
    origens: { nome: "instalacao", cor: "instalacao" },
  })),
}));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { audit } from "@/lib/audit";
import { sendEmail } from "@/lib/email/roteador";
import { createAdminClient } from "@/lib/supabase/admin";

import { PATCH } from "./route";

const ORG = "22222222-2222-4222-8222-222222222222";
const OTHER_ORG = "44444444-4444-4444-8444-444444444444";
const TARGET = "33333333-3333-4333-8333-333333333333";
const ADMIN = "11111111-1111-4111-8111-111111111111";

const steps: string[] = [];

interface Vinculo {
  organization_id: string;
  revoked_at: string | null;
  timezone?: string;
}

function mockAdmin(opts: {
  membro?: boolean;
  /** All target memberships, including revoked ones; the stub applies `.eq`/`.is` filters. */
  vinculos?: Vinculo[];
  ehAdminDaPlataforma?: boolean;
  emailAtual?: string;
  nome?: string | null;
  erroNoUpdate?: { code?: string; message: string } | null;
  erroNaCentral?: boolean;
  erroEmPlatformAdmins?: boolean;
}) {
  const updateUserById = vi.fn(async () => {
    steps.push("gotrue.update");
    return { data: {}, error: opts.erroNoUpdate ?? null };
  });
  const insercoes: Array<Record<string, unknown>> = [];
  const remocoes: string[] = [];
  const leitura = (data: unknown, error: { message: string } | null = null) => {
    const b: Record<string, unknown> = {};
    b.select = () => b;
    b.eq = () => b;
    b.is = () => b;
    b.maybeSingle = async () => ({ data: error ? null : data, error });
    return b;
  };
  const memberships: Vinculo[] =
    opts.vinculos ?? (opts.membro === false ? [] : [{ organization_id: ORG, revoked_at: null }]);
  const membershipRead = () => {
    let rows = memberships.map((v) => ({
      user_id: TARGET,
      organization_id: v.organization_id,
      revoked_at: v.revoked_at,
    }));
    const b: Record<string, unknown> = {};
    b.select = () => b;
    b.eq = (col: string, val: string) => {
      rows = rows.filter((l) => (l as Record<string, unknown>)[col] === val);
      return b;
    };
    b.is = (col: string, val: null) => {
      rows = rows.filter((l) => (l as Record<string, unknown>)[col] === val);
      return b;
    };
    b.then = (r: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(r);
    return b;
  };
  const central = () => {
    const b: Record<string, unknown> = {};
    let inseridas: Array<Record<string, unknown>> = [];
    let removing = false;
    b.insert = (rows: Array<Record<string, unknown>>) => {
      steps.push("central.insert");
      inseridas = rows;
      insercoes.push(...rows);
      return b;
    };
    b.select = () => b;
    b.delete = () => {
      removing = true;
      return b;
    };
    b.in = (col: string, vals: string[]) => {
      if (col === "id") {
        steps.push("central.delete");
        remocoes.push(...vals);
      }
      return b;
    };
    b.then = (r: (v: unknown) => unknown) =>
      Promise.resolve(
        removing
          ? { error: null }
          : opts.erroNaCentral
            ? { data: null, error: { message: "boom" } }
            : {
                data: inseridas.map((l, i) => ({ id: `item-${i + 1}`, organization_id: l.organization_id })),
                error: null,
              },
      ).then(r);
    return b;
  };
  const admin = {
    from: (t: string) => {
      if (t === "user_organizations") return membershipRead();
      if (t === "organizations") {
        const b: Record<string, unknown> = {};
        let ids: string[] = [];
        b.select = () => b;
        b.in = (_col: string, vals: string[]) => {
          ids = vals;
          return b;
        };
        b.then = (r: (v: unknown) => unknown) =>
          Promise.resolve({
            data: memberships
              .filter((v) => ids.includes(v.organization_id))
              .map((v) => ({ id: v.organization_id, timezone: v.timezone ?? "America/Sao_Paulo" })),
            error: null,
          }).then(r);
        return b;
      }
      if (t === "platform_admins")
        return leitura(
          opts.ehAdminDaPlataforma ? { user_id: TARGET } : null,
          opts.erroEmPlatformAdmins ? { message: "statement timeout" } : null,
        );
      if (t === "agent_inbox_items") return central();
      throw new Error(`tabela inesperada: ${t}`);
    },
    auth: {
      admin: {
        getUserById: vi.fn(async () => ({
          data: {
            user: {
              id: TARGET,
              email: opts.emailAtual ?? "errado@exemplo.com",
              user_metadata: opts.nome === null ? {} : { full_name: opts.nome ?? "Maria Souza" },
            },
          },
          error: null,
        })),
        updateUserById,
      },
    },
  };
  vi.mocked(createAdminClient).mockReturnValue(admin as never);
  return { updateUserById, insercoes, remocoes };
}

function makeRequest(email: unknown) {
  return PATCH(
    new NextRequest(`http://x/api/v1/admin/tenants/${ORG}/members/${TARGET}/email`, {
      method: "PATCH",
      body: JSON.stringify({ email }),
    }),
    { params: Promise.resolve({ id: ORG, userId: TARGET }) },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  steps.length = 0;
  vi.mocked(sendEmail).mockImplementation(async () => {
    steps.push("email.antigo");
    return { ok: true, id: "m1", via: "resend" };
  });
  g.linhaDoAdmin = { user_id: ADMIN, scope: "full", mfa_required: false, revoked_at: null };
  g.isMfaOutstanding.mockResolvedValue(false);
});

describe("member email change", () => {
  it("updates GoTrue with email_confirm and normalizes to lowercase", async () => {
    const { updateUserById } = mockAdmin({});
    const res = await makeRequest("  Certo@Exemplo.COM ");
    expect(res.status).toBe(200);
    expect(updateUserById).toHaveBeenCalledWith(TARGET, {
      email: "certo@exemplo.com",
      email_confirm: true,
    });
  });

  it("audits only hashes, never plaintext email addresses", async () => {
    mockAdmin({});
    await makeRequest("certo@exemplo.com");
    const call = vi.mocked(audit).mock.calls[0]![0] as {
      action: string;
      metadata: Record<string, unknown>;
    };
    expect(call.action).toBe("member.email_changed");
    expect(JSON.stringify(call.metadata)).not.toContain("certo@exemplo.com");
    expect(call.metadata.email_hash_novo).toBe(`h${"certo@exemplo.com".length}`);
  });

  it("email used by another login: 409, not 500", async () => {
    mockAdmin({
      erroNoUpdate: {
        code: "email_exists",
        message: "A user with this email address has already been registered",
      },
    });
    const res = await makeRequest("ocupado@exemplo.com");
    expect(res.status).toBe(409);
  });

  it("same as the current email: 409 without calling GoTrue", async () => {
    const { updateUserById } = mockAdmin({ emailAtual: "igual@exemplo.com" });
    const res = await makeRequest("IGUAL@exemplo.com");
    expect(res.status).toBe(409);
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it("invalid format: 400", async () => {
    mockAdmin({});
    expect((await makeRequest("nao-e-email")).status).toBe(400);
  });

  it("non-member of this tenant: 404", async () => {
    const { updateUserById } = mockAdmin({ membro: false });
    expect((await makeRequest("certo@exemplo.com")).status).toBe(404);
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it("platform admin: 403 prevents another admin's account from being taken over here", async () => {
    const { updateUserById } = mockAdmin({ ehAdminDaPlataforma: true });
    expect((await makeRequest("certo@exemplo.com")).status).toBe(403);
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it("failed platform_admins read: 500 and no change — the account takeover guard fails CLOSED", async () => {
    const { updateUserById, insercoes } = mockAdmin({ ehAdminDaPlataforma: true, erroEmPlatformAdmins: true });
    expect((await makeRequest("certo@exemplo.com")).status).toBe(500);
    expect(updateUserById).not.toHaveBeenCalled();
    expect(insercoes).toHaveLength(0);
  });

  it("admin with a TOTP factor and an aal1 session: 403 mfa_required and no change", async () => {
    const { updateUserById } = mockAdmin({});
    g.isMfaOutstanding.mockResolvedValue(true);
    const res = await makeRequest("certo@exemplo.com");
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("mfa_required");
    expect(updateUserById).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("admin without an enrolled factor: the change proceeds because MFA is optional", async () => {
    const { updateUserById } = mockAdmin({});
    g.isMfaOutstanding.mockResolvedValue(false);
    expect((await makeRequest("certo@exemplo.com")).status).toBe(200);
    expect(updateUserById).toHaveBeenCalledTimes(1);
  });

  it("support access (support_readonly): 403 forbidden_scope and no change", async () => {
    const { updateUserById } = mockAdmin({});
    g.linhaDoAdmin = { user_id: ADMIN, scope: "support_readonly", mfa_required: false, revoked_at: null };
    const res = await makeRequest("certo@exemplo.com");
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("forbidden_scope");
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it("(a) the company's alerts center gets ONE notice with the name and no address", async () => {
    const { insercoes } = mockAdmin({ emailAtual: "antigo@exemplo.com" });
    expect((await makeRequest("novo@exemplo.com")).status).toBe(200);
    expect(insercoes).toHaveLength(1);
    const item = insercoes[0]!;
    expect(item).toMatchObject({
      organization_id: ORG,
      kind: "email_de_login_trocado",
      severity: "warn",
    });
    const noticeText = `${String(item.title)} ${String(item.body)}`;
    expect(noticeText).toContain("Maria Souza");
    expect(noticeText).not.toContain("@");
  });

  it("(a) REVOKED membership in the path tenant: 404 rather than notifying a former company", async () => {
    const { updateUserById, insercoes } = mockAdmin({
      vinculos: [
        { organization_id: ORG, revoked_at: "2026-09-01T00:00:00Z" },
        { organization_id: OTHER_ORG, revoked_at: null },
      ],
    });
    expect((await makeRequest("novo@exemplo.com")).status).toBe(404);
    expect(insercoes).toHaveLength(0);
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it("(a) one login: EVERY company with active access gets the notice, but a revoked one does not", async () => {
    const TERCEIRA = "55555555-5555-4555-8555-555555555555";
    const { insercoes } = mockAdmin({
      vinculos: [
        { organization_id: ORG, revoked_at: null },
        { organization_id: OTHER_ORG, revoked_at: null, timezone: "Europe/Lisbon" },
        { organization_id: TERCEIRA, revoked_at: "2026-09-01T00:00:00Z" },
      ],
    });
    expect((await makeRequest("novo@exemplo.com")).status).toBe(200);
    expect(insercoes.map((i) => i.organization_id).sort()).toEqual([ORG, OTHER_ORG].sort());
    for (const i of insercoes) expect(`${String(i.title)} ${String(i.body)}`).not.toContain("@");
    const call = vi.mocked(audit).mock.calls[0]![0] as { metadata: Record<string, unknown> };
    expect(call.metadata.avisos_na_central).toEqual(["item-1", "item-2"]);
  });

  it("(a) GoTrue rejects after two companies were notified: BOTH notices are rolled back", async () => {
    const { remocoes } = mockAdmin({
      vinculos: [
        { organization_id: ORG, revoked_at: null },
        { organization_id: OTHER_ORG, revoked_at: null },
      ],
      erroNoUpdate: { code: "email_exists", message: "already been registered" },
    });
    expect((await makeRequest("ocupado@exemplo.com")).status).toBe(409);
    expect(remocoes).toEqual(["item-1", "item-2"]);
  });

  it("(a) without a registered name, the notice says 'a team member' and never falls back to email", async () => {
    const { insercoes } = mockAdmin({ nome: null });
    await makeRequest("novo@exemplo.com");
    expect(String(insercoes[0]!.body)).toContain("a team member");
    expect(String(insercoes[0]!.body)).not.toContain("@");
  });

  it("(a) does not disclose a name that is itself an email address", async () => {
    const { insercoes } = mockAdmin({ nome: "maria@exemplo.com" });
    await makeRequest("novo@exemplo.com");
    expect(`${String(insercoes[0]!.title)} ${String(insercoes[0]!.body)}`).not.toContain("@");
  });

  it("(a) creates the notice BEFORE the change; if it fails, returns 500 without changing anything", async () => {
    const { updateUserById } = mockAdmin({ erroNaCentral: true });
    const res = await makeRequest("novo@exemplo.com");
    expect(res.status).toBe(500);
    expect(updateUserById).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("(a) GoTrue rejects an email already in use: 409 and the new notice is rolled back", async () => {
    const { remocoes } = mockAdmin({
      erroNoUpdate: { code: "email_exists", message: "already been registered" },
    });
    expect((await makeRequest("ocupado@exemplo.com")).status).toBe(409);
    expect(remocoes).toEqual(["item-1"]);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("(b) notifies the OLD address after the change using installation branding in the sender", async () => {
    mockAdmin({ emailAtual: "antigo@exemplo.com" });
    await makeRequest("novo@exemplo.com");
    expect(steps).toEqual(["central.insert", "gotrue.update", "email.antigo"]);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const delivery = vi.mocked(sendEmail).mock.calls[0]![0];
    expect(delivery.to).toBe("antigo@exemplo.com");
    expect(delivery.fromName).toBe("Marca X");
    expect(`${delivery.subject} ${delivery.html} ${delivery.text ?? ""}`).not.toContain("novo@exemplo.com");
  });

  it("(b) without delivery configured: the change returns 200 and records that the notice was not sent", async () => {
    const { updateUserById } = mockAdmin({});
    vi.mocked(sendEmail).mockResolvedValue({ ok: false, error: "not_configured" });
    expect((await makeRequest("novo@exemplo.com")).status).toBe(200);
    expect(updateUserById).toHaveBeenCalledTimes(1);
    const call = vi.mocked(audit).mock.calls[0]![0] as { metadata: Record<string, unknown> };
    expect(call.metadata).toMatchObject({
      avisos_na_central: ["item-1"],
      aviso_ao_endereco_antigo: "sem_envio_configurado",
    });
  });

  it("(b) a delivery exception does not prevent the change either", async () => {
    mockAdmin({});
    vi.mocked(sendEmail).mockRejectedValue(new Error("smtp caiu"));
    expect((await makeRequest("novo@exemplo.com")).status).toBe(200);
    const call = vi.mocked(audit).mock.calls[0]![0] as { metadata: Record<string, unknown> };
    expect(call.metadata.aviso_ao_endereco_antigo).toBe("falhou");
  });
});
