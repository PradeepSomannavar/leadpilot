import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  audit: vi.fn(),
  loadAuthUser: vi.fn(),
  resolveActiveOrg: vi.fn(),
  createAdminClient: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: mocks.loadAuthUser,
  resolveActiveOrg: mocks.resolveActiveOrg,
  isMfaOutstanding: async () => false,
}));
vi.mock("@/lib/auth/can-administer-company", () => ({ canManageCompany: () => true }));
vi.mock("@/lib/impersonate/support", () => ({ supportWriteError: () => null }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));

import { combineInterfaces } from "@/lib/navigation/interface";

import { updateLockUntilTakeover, updateCompanyInterface } from "./updateCompanyInterface";

const ORG = "11111111-1111-4111-8111-111111111111";

function mockAdminWith(saved: unknown) {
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
      b.eq = (col: string, id: unknown) => {
        expect([col, id]).toEqual(["id", ORG]);
        if (payload === null) return b;
        updates.push(payload);
        return Promise.resolve({ error: null });
      };
      b.maybeSingle = async () => ({ data: { interface_settings: structuredClone(saved) }, error: null });
      return b;
    },
    rpc: () => Promise.resolve({ error: null }),
  };
  mocks.createAdminClient.mockReturnValue(admin);
  return updates;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadAuthUser.mockResolvedValue({ id: "u1", support: null });
  mocks.resolveActiveOrg.mockResolvedValue({ orgId: ORG, role: "admin" });
});

describe("atualizarInterfaceDaEmpresa (Menu card)", () => {
  it("changing the menu preserves the saved lock", async () => {
    const updates = mockAdminWith({ preset: "full", lockUntilTakeover: true });
    expect(await updateCompanyInterface({ preset: "simplified" })).toEqual({ ok: true });
    expect(updates).toEqual([{ interface_settings: { preset: "simplified", lockUntilTakeover: true } }]);
  });

  it("a stale `true` from mount does not re-enable a lock disabled later", async () => {
    const updates = mockAdminWith({ preset: "full" });
    await updateCompanyInterface({ preset: "simplified", lockUntilTakeover: true });
    expect(updates).toEqual([{ interface_settings: { preset: "simplified" } }]);
  });
});

describe("atualizarBloqueioAteAssumir (Inbox card)", () => {
  it("enabling the lock preserves destinations saved after mount", async () => {
    const updates = mockAdminWith({ preset: "full", destinations: ["/app/inbox"] });
    expect(await updateLockUntilTakeover(true)).toEqual({ ok: true });
    expect(updates).toEqual([
      { interface_settings: { preset: "full", destinations: ["/app/inbox"], lockUntilTakeover: true } },
    ]);
  });

  it("disabling the lock removes the key and leaves the menu unchanged", async () => {
    const updates = mockAdminWith({ preset: "simplified", lockUntilTakeover: true });
    await updateLockUntilTakeover(false);
    expect(updates).toEqual([{ interface_settings: { preset: "simplified" } }]);
  });

  it("rejects non-boolean input before reading anything", async () => {
    expect(await updateLockUntilTakeover("true" as never)).toEqual({ ok: false, error: "validation_failed" });
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });
});

describe("two keys sharing one field (#3012 × #3179)", () => {
  it("enabling the lock in the Inbox card does not clear purchase fields", async () => {
    const updates = mockAdminWith({ preset: "full", purchase_fields: ["destino"] });
    await updateLockUntilTakeover(true);
    expect(updates).toEqual([
      { interface_settings: { preset: "full", purchase_fields: ["destino"], lockUntilTakeover: true } },
    ]);
  });

  it("saving purchase fields in the Menu card does not clear the lock", async () => {
    const updates = mockAdminWith({ preset: "full", lockUntilTakeover: true });
    await updateCompanyInterface({ preset: "full", purchase_fields: ["destino", "hospedagem"] });
    expect(updates).toEqual([
      {
        interface_settings: {
          preset: "full",
          purchase_fields: ["destino", "hospedagem"],
          lockUntilTakeover: true,
        },
      },
    ]);
  });

  it("the combined interface contains both company keys", () => {
    const daEmpresa = { preset: "full", purchase_fields: ["destino"], lockUntilTakeover: true };
    expect(combineInterfaces(daEmpresa, null)).toMatchObject({
      purchase_fields: ["destino"],
      lockUntilTakeover: true,
    });
    expect(combineInterfaces(daEmpresa, { preset: "simplified" })).toMatchObject({
      purchase_fields: ["destino"],
      lockUntilTakeover: true,
    });
  });
});
