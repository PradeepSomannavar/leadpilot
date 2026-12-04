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
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { definirEntradaAutomaticaNoFunil } from "./definirEntradaAutomaticaNoFunil";

const USER = { id: "00000000-0000-4000-8000-000000000001", support: null };
const ORG = "11111111-1111-4111-8111-111111111111";
const pipeline = "44444444-4444-4444-8444-444444444444";

/** The `settings` already saved must survive the key change. */
const CURRENT_SETTINGS = {
  branding: { accent_hex: "#123456" },
  crm: { cliente_pela_agenda: true },
};

let writes: unknown[];

function mockAdmin() {
  return {
    from(table: string) {
      let payload: unknown = null;
      const elo: Record<string, unknown> = {};
      elo.select = () => elo;
      elo.eq = (column: string, value: unknown) => {
        if (payload !== null) {
          writes.push({ tabela: table, payload, id: value });
          return Promise.resolve({ error: null });
        }
        return elo;
      };
      elo.update = (p: unknown) => {
        payload = p;
        return elo;
      };
      elo.maybeSingle = async () => {
        if (table === "organizations")
          return { data: { settings: structuredClone(CURRENT_SETTINGS) }, error: null };
        return { data: null, error: null };
      };
      return elo;
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  writes = [];
  mocks.createAdminClient.mockReturnValue(mockAdmin());
  mocks.loadAuthUser.mockResolvedValue(USER);
  mocks.resolveActiveOrg.mockResolvedValue({ orgId: ORG, role: "manager" });
  mocks.isMfaOutstanding.mockResolvedValue(false);
});

describe("definirEntradaAutomaticaNoFunil", () => {
  it.each(["viewer", "agent"])("%s is rejected and nothing is written", async (role) => {
    mocks.resolveActiveOrg.mockResolvedValue({ orgId: ORG, role });

    const r = await definirEntradaAutomaticaNoFunil({ ativa: true });

    expect(r).toEqual({ ok: false, error: "forbidden_role" });
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("rejects a non-boolean input before any reads", async () => {
    const r = await definirEntradaAutomaticaNoFunil({ ativa: "sim" } as never);

    expect(r).toEqual({ ok: false, error: "validation_failed" });
    expect(mocks.loadAuthUser).not.toHaveBeenCalled();
  });

  it("enabling without a funnel saves the entry destination and preserves the rest of settings", async () => {
    const r = await definirEntradaAutomaticaNoFunil({ ativa: true });

    expect(r).toEqual({ ok: true });
    expect(writes).toHaveLength(1);
    const saved = writes[0] as { id: unknown; payload: { settings: Record<string, unknown> } };
    expect(saved.id).toBe(ORG);
    expect(saved.payload.settings).toMatchObject({
      branding: { accent_hex: "#123456" },
      crm: { cliente_pela_agenda: true },
    });
    expect(saved.payload.settings.entrada_automatica_no_funil).toEqual({ ativa: true });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "settings.entrada_automatica_no_funil_updated",
        organizationId: ORG,
        metadata: { ativa: true },
      }),
    );
  });

  it("disabling saves `ativa: false` and discards the funnel from an earlier version", async () => {
    const r = await definirEntradaAutomaticaNoFunil({
      ativa: false,
      pipeline_id: pipeline,
    } as never);

    expect(r).toEqual({ ok: true });
    const saved = writes[0] as { payload: { settings: Record<string, unknown> } };
    expect(saved.payload.settings.entrada_automatica_no_funil).toEqual({ ativa: false });
  });
});
