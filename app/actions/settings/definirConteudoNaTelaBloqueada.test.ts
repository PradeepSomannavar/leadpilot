import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  audit: vi.fn(),
  loadAuthUser: vi.fn(),
  resolveActiveOrg: vi.fn(),
  isMfaOutstanding: vi.fn(),
  createAdminClient: vi.fn(),
  supportWriteError: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: mocks.loadAuthUser,
  resolveActiveOrg: mocks.resolveActiveOrg,
  isMfaOutstanding: mocks.isMfaOutstanding,
}));
vi.mock("@/lib/impersonate/support", () => ({ supportWriteError: mocks.supportWriteError }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));

import { definirConteudoNaTelaBloqueada } from "./definirConteudoNaTelaBloqueada";

const USER = { id: "00000000-0000-4000-8000-000000000001", support: null };
const ORG = "11111111-1111-4111-8111-111111111111";

const CURRENT_SETTINGS = {
  security: { mfa_required: true },
  routing: { mode: "round_robin" },
  notificacoes: { outra: 1 },
};

function mockWritingAdmin() {
  const saved = { updates: [] as Array<{ payload: unknown; id: unknown }>, leituras: [] as unknown[] };
  const admin = {
    from(table: string) {
      expect(table).toBe("organizations");
      let payload: unknown = null;
      const b: Record<string, unknown> = {};
      b.select = () => b;
      b.update = (p: unknown) => {
        payload = p;
        return b;
      };
      b.eq = (_col: string, id: unknown) => {
        if (payload !== null) {
          saved.updates.push({ payload, id });
          return Promise.resolve({ error: null });
        }
        saved.leituras.push(id);
        return b;
      };
      b.maybeSingle = async () => ({ data: { settings: structuredClone(CURRENT_SETTINGS) }, error: null });
      return b;
    },
  };
  return { admin, gravado: saved };
}

let fake: ReturnType<typeof mockWritingAdmin>;

beforeEach(() => {
  vi.clearAllMocks();
  fake = mockWritingAdmin();
  mocks.createAdminClient.mockReturnValue(fake.admin);
  mocks.loadAuthUser.mockResolvedValue(USER);
  mocks.resolveActiveOrg.mockResolvedValue({ orgId: ORG, role: "admin" });
  mocks.isMfaOutstanding.mockResolvedValue(false);
  mocks.supportWriteError.mockReturnValue(null);
});

describe("definirConteudoNaTelaBloqueada", () => {
  it("rejects a value outside the enum without touching the database", async () => {
    expect(await definirConteudoNaTelaBloqueada("tudo" as never)).toEqual({ ok: false, erro: "invalido" });
    expect(mocks.loadAuthUser).not.toHaveBeenCalled();
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it.each(["viewer", "agent", "manager"])("rejects %s", async (role) => {
    mocks.resolveActiveOrg.mockResolvedValue({ orgId: ORG, role });
    expect(await definirConteudoNaTelaBloqueada("oculto")).toEqual({ ok: false, erro: "sem_permissao" });
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it("rejects read-only support", async () => {
    mocks.supportWriteError.mockReturnValue("read-only");
    expect(await definirConteudoNaTelaBloqueada("oculto")).toEqual({ ok: false, erro: "somente_leitura" });
  });

  it("handles a missing session and a missing company", async () => {
    mocks.loadAuthUser.mockResolvedValueOnce(null);
    expect(await definirConteudoNaTelaBloqueada("oculto")).toEqual({ ok: false, erro: "sessao" });
    mocks.resolveActiveOrg.mockResolvedValueOnce(null);
    expect(await definirConteudoNaTelaBloqueada("oculto")).toEqual({ ok: false, erro: "sem_empresa" });
  });

  it("rejects a session with pending two-step verification", async () => {
    mocks.isMfaOutstanding.mockResolvedValue(true);
    expect(await definirConteudoNaTelaBloqueada("oculto")).toEqual({ ok: false, erro: "mfa" });
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it("does not write or audit the current value (the default 'nome')", async () => {
    expect(await definirConteudoNaTelaBloqueada("nome")).toEqual({ ok: true, valor: "nome", mudou: false });
    expect(fake.gravado.updates).toEqual([]);
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("saves a new value to the session organization, preserves the other settings, audits, and revalidates", async () => {
    expect(await definirConteudoNaTelaBloqueada("oculto")).toEqual({ ok: true, valor: "oculto", mudou: true });
    expect(fake.gravado.leituras).toEqual([ORG]);
    expect(fake.gravado.updates).toEqual([
      {
        id: ORG,
        payload: {
          settings: {
            security: { mfa_required: true },
            routing: { mode: "round_robin" },
            notificacoes: { outra: 1, conteudo_na_tela_bloqueada: "oculto" },
          },
        },
      },
    ]);
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "notificacoes.tela_bloqueada_alterada",
        actorUserId: USER.id,
        organizationId: ORG,
        resourceType: "organization",
        resourceId: ORG,
        metadata: { anterior: "nome", novo: "oculto" },
      }),
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/app/settings/notifications");
  });
});
