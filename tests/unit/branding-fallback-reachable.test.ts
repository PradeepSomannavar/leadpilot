import { afterEach, describe, expect, it, vi } from "vitest";

import { brandingCss } from "@/lib/branding/css";
import { fallbackReason, recordBrandingState } from "@/lib/branding/installation";
import { PRODUCT_SCALE } from "@/lib/branding/product-schedule";
import { environmentLayer, resolveLayeredBranding } from "@/lib/branding/resolve";
import { platformBrandingSchema } from "@/lib/schemas/settings";

function fallbackOfEnvironment(APP_ACCENT_HEX: string): string | null {
  const brand = resolveLayeredBranding([environmentLayer({ APP_ACCENT_HEX })], PRODUCT_SCALE);
  const { motivos: reasons } = brandingCss(brand.cor);
  return fallbackReason([...brand.motivos, ...reasons]);
}

describe("`fallback_at` through `.env` — the path that exists", () => {
  it("(a) crooked hex in `.env` turns on the alarm with the right reason", () => {


    for (const value of ["verde", "#GG0000", "rgb(0,255,0)", "#12345"]) {
      expect(fallbackOfEnvironment(value), `APP_ACCENT_HEX=${value}`).toBe("semente_invalida");
    }
  });

  it("(b) good color DOES NOT light up — alarm goes off, which is the other half of the loop", () => {
    const brand = resolveLayeredBranding(
      [environmentLayer({ APP_ACCENT_HEX: "#0b3d2e" })],
      PRODUCT_SCALE,
    );
    expect(brand.motivos.length).toBeGreaterThan(0);
    expect(fallbackOfEnvironment("#0b3d2e")).toBeNull();


    expect(fallbackOfEnvironment("")).toBeNull();
    expect(fallbackOfEnvironment("   ")).toBeNull();
  });

  it("(c) hex without hash paints and does not light — deliberate tolerance", () => {
    const brand = resolveLayeredBranding(
      [environmentLayer({ APP_ACCENT_HEX: "0ea5e9" })],
      PRODUCT_SCALE,
    );
    expect(brand.cor?.semente).toBe("#0ea5e9");
    expect(brand.origens.cor).toBe("env");
    expect(fallbackOfEnvironment("0ea5e9")).toBeNull();
  });
});

describe("the input port — `lib/env.ts` does not validate the color shape", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("(a2) the environment's schema accepts crooked hex, and this is what makes (a) achievable", async () => {
    vi.resetModules();
    vi.stubEnv("APP_ACCENT_HEX", "verde");
    const { env } = await import("@/lib/env");
    expect(env.APP_ACCENT_HEX).toBe("verde");



    expect(fallbackOfEnvironment(env.APP_ACCENT_HEX)).toBe("semente_invalida");
  });
});

describe("`fallback_at` across the screen — the path that doesn't exist", () => {
  it("(d) the Server Action refuses crooked hex before any writing", () => {
    for (const value of ["verde", "#GG0000", "rgb(0,255,0)", "#12345"]) {
      const read = platformBrandingSchema.safeParse({
        app_name: "Revenda XPTO",
        logo_url: null,
        accent_hex: value,
        accent_dark_hex: null,
        show_powered_by: true,
      });
      expect(read.success, `accent_hex=${value} deveria ser recusado`).toBe(false);
    }

    expect(
      platformBrandingSchema.safeParse({
        app_name: "Revenda XPTO",
        logo_url: null,
        accent_hex: "#0b3d2e",
        accent_dark_hex: null,
        show_powered_by: true,
      }).success,
    ).toBe(true);
  });
});

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    throw new Error("createAdminClient não devia ser chamado sem linha");
  },
}));

describe("record state without line", () => {
  it("(e) `registrarEstadoDaMarca(null, motivo)` returns without recording and without releasing", async () => {
    await expect(recordBrandingState(null, "semente_invalida")).resolves.toBeUndefined();
    await expect(recordBrandingState(null, null)).resolves.toBeUndefined();
  });
});
