import { beforeEach, describe, expect, it, vi } from "vitest";

const database = vi.hoisted(() => ({ nome: "Marca antes", leituras: 0 }));
vi.mock("@/lib/env", () => ({ env: { APP_NAME: "Marca de piso" } }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const query = {
      abortSignal: (sign: AbortSignal) => query,
      maybeSingle: async () => {
        database.leituras += 1;
        return {
          data: {
            app_name: database.nome,
            logo_url: null,
            logo_path: null,
            accent_hex: null,
            show_powered_by: true,
            seeded_from_env: false,
            fallback_at: null,
            fallback_reason: null,
          },
          error: null,
        };
      },
    };
    return { from: () => ({ select: () => ({ eq: () => query }) }) };
  },
}));

beforeEach(async () => {
  database.nome = "Marca antes";
  database.leituras = 0;
  vi.resetModules();
  (await import("@/lib/branding/installation")).invalidateInstallationBranding();
});

describe("the shipping mark is read immediately", () => {
  it("sending sees writing from another process and does not read or replace the facade memo", async () => {
    const { outputBranding: brandOfOutput } = await import("@/lib/branding/exit");
    expect((await brandOfOutput(null)).nome).toBe("Marca antes");
    database.nome = "Marca depois";
    expect((await brandOfOutput(null, { semMemo: true })).nome).toBe("Marca depois");
    expect((await brandOfOutput(null)).nome).toBe("Marca antes");
    expect(database.leituras).toBe(2);
  });
});
