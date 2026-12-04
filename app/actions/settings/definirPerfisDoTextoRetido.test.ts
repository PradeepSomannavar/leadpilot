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

import { definirPerfisDoTextoRetido } from "./definirPerfisDoTextoRetido";

const USER = { id: "00000000-0000-4000-8000-000000000001", support: null };
const SESSION_ORG = "11111111-1111-4111-8111-111111111111";

/** The `settings` already saved must survive the key change. */
const CURRENT_SETTINGS = {
  branding: { accent_hex: "#123456" },
  llm: { default_model: "modelo-x" },
};

function adminThatWrites() {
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

let fake: ReturnType<typeof adminThatWrites>;

beforeEach(() => {
  vi.clearAllMocks();
  fake = adminThatWrites();
  mocks.createAdminClient.mockReturnValue(fake.admin);
  mocks.loadAuthUser.mockResolvedValue(USER);
  mocks.resolveActiveOrg.mockResolvedValue({ orgId: SESSION_ORG, role: "admin" });
  mocks.isMfaOutstanding.mockResolvedValue(false);
});

describe("definirPerfisDoTextoRetido", () => {
  it.each(["viewer", "agent", "manager"])("%s is rejected and nothing is written", async (role) => {
    mocks.resolveActiveOrg.mockResolvedValue({ orgId: SESSION_ORG, role });

    const r = await definirPerfisDoTextoRetido(["admin"]);

    expect(r).toEqual({ ok: false, error: "forbidden_role" });
    expect(fake.gravado.updates).toHaveLength(0);
  });

  it("admin saves to the SESSION organization, preserving the other keys", async () => {
    const r = await definirPerfisDoTextoRetido(["manager", "admin"]);

    expect(r).toEqual({ ok: true });
    expect(fake.gravado.leituras).toEqual([SESSION_ORG]);
    expect(fake.gravado.updates).toHaveLength(1);
    expect(fake.gravado.updates[0]!.id).toBe(SESSION_ORG);
    expect(fake.gravado.updates[0]!.payload).toEqual({
      settings: {
        branding: { accent_hex: "#123456" },
        llm: { default_model: "modelo-x" },
        texto_retido: { perfis: ["manager", "admin"] },
      },
    });
  });

  it("an empty list is a valid value — it is the factory default", async () => {
    const r = await definirPerfisDoTextoRetido([]);

    expect(r).toEqual({ ok: true });
    expect(fake.gravado.updates[0]!.payload).toMatchObject({ settings: { texto_retido: { perfis: [] } } });
  });

  it("%s and values outside the list are rejected by validation", async () => {
    await expect(definirPerfisDoTextoRetido(["super_admin"])).resolves.toEqual({
      ok: false,
      error: "validation_failed",
    });
    await expect(definirPerfisDoTextoRetido("admin" as unknown as string[])).resolves.toEqual({
      ok: false,
      error: "validation_failed",
    });
    expect(fake.gravado.updates).toHaveLength(0);
  });

  it("audits the change with before/after values, roles only", async () => {
    await definirPerfisDoTextoRetido(["manager"]);

    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "settings.retained_text_profiles_updated",
        actorUserId: USER.id,
        organizationId: SESSION_ORG,
        metadata: { de: [], para: ["manager"] },
      }),
    );
  });

  it("does not write without current MFA", async () => {
    mocks.isMfaOutstanding.mockResolvedValue(true);

    const r = await definirPerfisDoTextoRetido(["manager"]);

    expect(r).toEqual({ ok: false, error: "mfa_required" });
    expect(fake.gravado.updates).toHaveLength(0);
  });
});
