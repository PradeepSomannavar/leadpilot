import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import { createAdminClient } from "@/lib/supabase/admin";
import { clearModulesMemo } from "@/lib/installation/modules";
import { isMileageReviewEnabled, isMileageReviewEnabledWithMemo } from "@/lib/mileage-review/module";

type Response = { data: unknown; error: { code: string; message: string } | null };

function customerWith(platformConfig: Response | (() => never)) {
  const readings: string[] = [];
  const chain = (table: string) => {
    const resolveLocal = () => {
      if (table === "platform_config") {
        if (typeof platformConfig === "function") platformConfig();
        return platformConfig as Response;
      }
      return { data: [], error: null };
    };
    const inLocal: Record<string, unknown> = {};
    for (const method of ["select", "in", "eq"]) inLocal[method] = () => inLocal;
    inLocal.then = (ok: (v: Response) => unknown, failure: (e: unknown) => unknown) => {
      try {
        return Promise.resolve(resolveLocal()).then(ok, failure);
      } catch (errorLocal) {
        return Promise.reject(errorLocal).then(ok, failure);
      }
    };
    return inLocal;
  };
  return {
    leituras: readings,
    cliente: {
      from: (tableLocal: string) => {
        readings.push(tableLocal);
        return chain(tableLocal);
      },
    },
  };
}

beforeEach(() => {
  clearModulesMemo();
  vi.mocked(createAdminClient).mockReset();
});
afterEach(() => clearModulesMemo());

describe("Mileage review — only ligado enables", () => {
  it("Missing platform_config row means factory-default disabled", async () => {
    const { cliente: customer } = customerWith({ data: [], error: null });
    vi.mocked(createAdminClient).mockReturnValue(customer as never);
    expect(await isMileageReviewEnabled()).toBe(false);
  });

  it("MODULO_REVISAO_POR_KM with ligado enables", async () => {
    const { cliente: customerLocal } = customerWith({ data: [{ chave: "MODULO_REVISAO_POR_KM", valor: "ligado" }], error: null });
    vi.mocked(createAdminClient).mockReturnValue(customerLocal as never);
    expect(await isMileageReviewEnabled()).toBe(true);
  });

  it("Unexpected sim, true or desligado values disable", async () => {
    for (const value of ["sim", "true", "desligado", null]) {
      const { cliente: customerLocal2 } = customerWith({ data: [{ chave: "MODULO_REVISAO_POR_KM", valor: value }], error: null });
      vi.mocked(createAdminClient).mockReturnValue(customerLocal2 as never);
      expect(await isMileageReviewEnabled()).toBe(false);
    }
  });

  it("Another enabled module does not enable this one", async () => {
    const { cliente: customerLocal3 } = customerWith({ data: [{ chave: "MODULO_COLD_CALL", valor: "ligado" }], error: null });
    vi.mocked(createAdminClient).mockReturnValue(customerLocal3 as never);
    expect(await isMileageReviewEnabled()).toBe(false);
  });

  it("Database-rejected platform_config disables, failing closed", async () => {
    const { cliente: customerLocal4 } = customerWith({ data: null, error: { code: "42501", message: "permission denied" } });
    vi.mocked(createAdminClient).mockReturnValue(customerLocal4 as never);
    expect(await isMileageReviewEnabled()).toBe(false);
  });

  it("A throwing database read disables without throwing", async () => {
    const { cliente: customerLocal5 } = customerWith(() => {
      throw new Error("ECONNREFUSED");
    });
    vi.mocked(createAdminClient).mockReturnValue(customerLocal5 as never);
    await expect(isMileageReviewEnabled()).resolves.toBe(false);
    await expect(isMileageReviewEnabledWithMemo()).resolves.toBe(false);
  });

  it("A throwing createAdminClient disables without throwing", async () => {
    vi.mocked(createAdminClient).mockImplementation(() => {
      throw new Error("Variáveis de ambiente inválidas");
    });
    await expect(isMileageReviewEnabled()).resolves.toBe(false);
    await expect(isMileageReviewEnabledWithMemo()).resolves.toBe(false);
  });
});

describe("Memoized mileage review reads the key once per window", () => {
  it("Ten consecutive script replies cause one platform_config read", async () => {
    const { cliente: customerLocal6, leituras: readingsLocal } = customerWith({ data: [], error: null });
    vi.mocked(createAdminClient).mockReturnValue(customerLocal6 as never);
    for (let i = 0; i < 10; i++) expect(await isMileageReviewEnabledWithMemo()).toBe(false);
    expect(readingsLocal.filter((t) => t === "platform_config")).toHaveLength(1);
  });
});
