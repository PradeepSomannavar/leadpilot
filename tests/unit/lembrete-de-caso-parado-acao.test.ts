import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "22222222-2222-4222-8222-222222222222";

const h = vi.hoisted(() => ({
  papel: "admin" as string,
  updates: [] as Array<{ patch: Record<string, unknown>; filtros: Array<[string, unknown]> }>,
  auditou: vi.fn(async (_: Record<string, unknown>) => undefined),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/audit", () => ({ audit: h.auditou }));
vi.mock("@/lib/impersonate/support", () => ({ supportWriteError: () => null }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: async () => ({
    id: "11111111-1111-4111-8111-111111111111",
    is_platform_admin: false,
    platform_admin_scope: null,
    support: null,
  }),
  resolveActiveOrg: async () => ({ orgId: ORG, role: h.papel }),
  isMfaOutstanding: async () => false,
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      expect(table).toBe("organizations");
      return {
        update: (patch: Record<string, unknown>) => {
          const record = { patch, filtros: [] as Array<[string, unknown]> };
          h.updates.push(record);
          return {
            eq: async (col: string, val: unknown) => {
              record.filtros.push([col, val]);
              return { error: null };
            },
          };
        },
      };
    },
  }),
}));

import { atualizarLembreteDeCasoParado } from "@/app/actions/settings/atualizarLembreteDeCasoParado";

beforeEach(() => {
  h.papel = "admin";
  h.updates = [];
  h.auditou.mockClear();
});

describe("atualizarLembreteDeCasoParado", () => {
  it("records the three columns in the session organization and leaves the track", async () => {
    const r = await atualizarLembreteDeCasoParado({ ligado: false, intervaloHoras: 4, teto: 5 });

    expect(r).toEqual({ ok: true });
    expect(h.updates).toEqual([
      {
        patch: { lembrete_caso_ligado: false, lembrete_caso_intervalo_horas: 4, lembrete_caso_teto: 5 },
        filtros: [["id", ORG]],
      },
    ]);
    expect(h.auditou).toHaveBeenCalledTimes(1);
    expect(h.auditou.mock.calls[0]?.[0]).toMatchObject({
      action: "ai.lembrete_de_caso_configurado",
      organizationId: ORG,
      resourceId: ORG,
    });
  });

  it("whoever does not administer receives forbidden_role and nothing is recorded", async () => {
    h.papel = "agent";
    expect(await atualizarLembreteDeCasoParado({ ligado: true, intervaloHoras: 24, teto: 3 })).toEqual({
      ok: false,
      error: "forbidden_role",
    });
    expect(h.updates).toHaveLength(0);
    expect(h.auditou).not.toHaveBeenCalled();
  });

  it.each([
    ["intervalo zero", { ligado: true, intervaloHoras: 0, teto: 3 }],
    ["intervalo acima de uma semana", { ligado: true, intervaloHoras: 169, teto: 3 }],
    ["intervalo fracionado", { ligado: true, intervaloHoras: 1.5, teto: 3 }],
    ["teto zero", { ligado: true, intervaloHoras: 24, teto: 0 }],
    ["teto acima de dez", { ligado: true, intervaloHoras: 24, teto: 11 }],
    ["campo a mais", { ligado: true, intervaloHoras: 24, teto: 3, organization_id: "outra" }],
  ])("%s is validation_failed, without writing", async (name, entry) => {
    expect(await atualizarLembreteDeCasoParado(entry as never)).toEqual({
      ok: false,
      error: "validation_failed",
    });
    expect(h.updates).toHaveLength(0);
  });
});
