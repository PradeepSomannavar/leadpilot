import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  audit: vi.fn(),
  loadAuthUser: vi.fn(),
  resolveActiveOrg: vi.fn(),
  isMfaOutstanding: vi.fn(),
  createAdminClient: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: mocks.loadAuthUser,
  resolveActiveOrg: mocks.resolveActiveOrg,
  isMfaOutstanding: mocks.isMfaOutstanding,
}));
vi.mock("@/lib/impersonate/support", () => ({ supportWriteError: () => null }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));

import { definirAiDecideDaEmpresa } from "./definirAiDecideDaEmpresa";

const USER = { id: "00000000-0000-4000-8000-000000000001", support: null };
const SESSION_ORG = "11111111-1111-4111-8111-111111111111";

/** Previously saved `settings` must survive a change to the key. */
const CURRENT_SETTINGS = {
  branding: { accent_hex: "#123456" },
  automacoes: { outra_chave: 7 },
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
  mocks.resolveActiveOrg.mockResolvedValue({ orgId: SESSION_ORG, role: "manager" });
  mocks.isMfaOutstanding.mockResolvedValue(false);
});

describe("definirAiDecideDaEmpresa", () => {
  it.each(["viewer", "agent"])("rejects %s and writes nothing", async (role) => {
    mocks.resolveActiveOrg.mockResolvedValue({ orgId: SESSION_ORG, role });

    expect(await definirAiDecideDaEmpresa(false)).toEqual({ ok: false, error: "forbidden_role" });
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("rejects non-boolean input before reading anything", async () => {
    expect(await definirAiDecideDaEmpresa("false" as never)).toEqual({ ok: false, error: "validation_failed" });
    expect(mocks.loadAuthUser).not.toHaveBeenCalled();
  });

  it("a manager writes to the SESSION'S organization and preserves other keys at both levels", async () => {
    expect(await definirAiDecideDaEmpresa(false)).toEqual({ ok: true });

    expect(fake.gravado.leituras).toEqual([SESSION_ORG]);
    expect(fake.gravado.updates).toEqual([
      {
        id: SESSION_ORG,
        payload: {
          settings: {
            branding: { accent_hex: "#123456" },
            automacoes: { outra_chave: 7, ai_decide: false },
          },
        },
      },
    ]);
  });

  it("the audit log records the change with the saved value", async () => {
    await definirAiDecideDaEmpresa(true);

    expect(mocks.audit).toHaveBeenCalledTimes(1);
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "settings.automation_ai_decide_updated",
        actorUserId: USER.id,
        organizationId: SESSION_ORG,
        resourceId: SESSION_ORG,
        metadata: { ligado: true },
      }),
    );
  });
});
