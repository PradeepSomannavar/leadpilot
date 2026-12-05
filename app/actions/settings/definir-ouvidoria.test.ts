import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  audit: vi.fn(),
  loadAuthUser: vi.fn(),
  resolveActiveOrg: vi.fn(),
  isMfaOutstanding: vi.fn(),
  createAdminClient: vi.fn(),
  moduloLigado: vi.fn(),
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
vi.mock("@/lib/instalacao/modulos", () => ({ isModuleEnabled: mocks.moduloLigado }));

import { definirOuvidoriaDaEmpresa } from "./definir-ouvidoria";

const ORG = "11111111-1111-4111-8111-111111111111";

function mockWritingAdmin() {
  const updates: unknown[] = [];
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
      b.eq = () => {
        if (payload !== null) {
          updates.push(payload);
          return Promise.resolve({ error: null });
        }
        return b;
      };
      b.maybeSingle = async () => ({ data: { settings: { crm: { x: 1 } } }, error: null });
      return b;
    },
  };
  return { admin, updates };
}

let fake: ReturnType<typeof mockWritingAdmin>;

beforeEach(() => {
  vi.clearAllMocks();
  fake = mockWritingAdmin();
  mocks.createAdminClient.mockReturnValue(fake.admin);
  mocks.loadAuthUser.mockResolvedValue({ id: "00000000-0000-4000-8000-000000000001", support: null });
  mocks.resolveActiveOrg.mockResolvedValue({ orgId: ORG, role: "admin" });
  mocks.isMfaOutstanding.mockResolvedValue(false);
  mocks.moduloLigado.mockResolvedValue(true);
});

describe("definirOuvidoriaDaEmpresa — the installation module", () => {
  it("⭐ rejects enabling without the module installed and writes nothing", async () => {
    mocks.moduloLigado.mockResolvedValue(false);

    expect(await definirOuvidoriaDaEmpresa({ ativa: true })).toEqual({
      ok: false,
      error: "modulo_nao_instalado",
    });
    expect(mocks.moduloLigado).toHaveBeenCalledWith(fake.admin, "ouvidoria");
    expect(fake.updates).toHaveLength(0);
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("still allows disabling without the module installed", async () => {
    mocks.moduloLigado.mockResolvedValue(false);

    expect(await definirOuvidoriaDaEmpresa({ ativa: false })).toEqual({ ok: true });
    expect(fake.updates).toEqual([{ settings: { crm: { x: 1 }, ouvidoria: { ativa: false } } }]);
  });

  it("saves the enabled state with the module installed and preserves the other settings (control)", async () => {
    expect(await definirOuvidoriaDaEmpresa({ ativa: true })).toEqual({ ok: true });
    expect(fake.updates).toEqual([{ settings: { crm: { x: 1 }, ouvidoria: { ativa: true } } }]);
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "settings.ouvidoria_updated", metadata: { ativa: true } }),
    );
  });
});
