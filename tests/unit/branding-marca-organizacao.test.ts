import { describe, expect, it } from "vitest";

import { deriveBranding } from "@/lib/branding/contrast";
import {
  organizationBrandingFromSettings,
  resolveOrganizationBranding,
} from "@/lib/branding/organization";
import { PRODUCT_SCALE } from "@/lib/branding/product-schedule";
import { organizationLayer, resolveLayeredBranding } from "@/lib/branding/resolve";


const INSTALLATION = {
  app_name: "Revenda XPTO",
  logo_url: "https://cdn.exemplo.com/revenda.svg",
  accent_hex: "#2563eb",
};

const ENVIRONMENT = { APP_NAME: "Do env", APP_ACCENT_HEX: "#123456" };

describe("layerOfOrganization — what the factory declares and what it remains silent", () => {
  it("without any marks, the layer says nothing", () => {
    expect(organizationLayer(null)).toEqual({ origem: "organizacao" });
    expect("cor" in organizationLayer(null)).toBe(false);
  });

  it("empty hex returns layer WITHOUT the key `cor`", () => {
    for (const empty of ["", "   ", null, undefined]) {
      const layer = organizationLayer({ app_name: "Loja da Ana", accent_hex: empty });
      expect("cor" in layer, `hex ${JSON.stringify(empty)} declarou cor`).toBe(false);
      expect(layer.nome).toBe("Loja da Ana");
    }
  });

  it("declares logo, and `null` continues to be NEUTRAL (does not erase the bottom layer)", () => {
    expect("logoUrl" in organizationLayer({ app_name: "Loja da Ana" })).toBe(true);
    expect(organizationLayer({ app_name: "Loja da Ana" }).logoUrl).toBeNull();
    expect(organizationLayer({ accent_hex: "#b3261e" }).logoUrl).toBeNull();



    const brand = resolveOrganizationBranding(
      { branding: { app_name: "Loja da Ana" } },
      INSTALLATION,
      ENVIRONMENT,
    );
    expect(brand.origens.logoUrl).not.toBe("organizacao");
  });

  it("a hex becomes an envelope in today's version, not the derived ramp", () => {


    const layer = organizationLayer({ accent_hex: "#B3261E" });
    expect(layer.cor).toMatchObject({ semente_hex: "#b3261e", papel_da_semente: "accent" });
  });
});

describe("precedence between the three floors", () => {
  it("the color of the ORGANIZATION wins over that of the installation", () => {
    const brand = resolveOrganizationBranding(
      { branding: { accent_hex: "#b3261e" } },
      INSTALLATION,
      ENVIRONMENT,
    );
    expect(brand.origens.cor).toBe("organizacao");
    expect(brand.cor?.semente).toBe("#b3261e");

    expect(brand.name).toBe("Revenda XPTO");
    expect(brand.logoUrl).toBe("https://cdn.exemplo.com/revenda.svg");
    expect(brand.origens.logoUrl).toBe("banco");
  });

  it("the name of the ORGANIZATION wins without dragging the color along", () => {
    const brand = resolveOrganizationBranding(
      { branding: { app_name: "Loja da Ana" } },
      INSTALLATION,
      ENVIRONMENT,
    );
    expect(brand.name).toBe("Loja da Ana");
    expect(brand.origens.nome).toBe("organizacao");
    expect(brand.origens.cor).toBe("banco");
    expect(brand.cor?.semente).toBe("#2563eb");
  });

  it("organization WITHOUT color falls on installation and DOES NOT issue reason", () => {
    for (const settings of [
      {},
      { branding: {} },
      { branding: { app_name: "Loja da Ana" } },
      { branding: { app_name: "Loja da Ana", accent_hex: null } },
      { branding: { app_name: "Loja da Ana", accent_hex: "  " } },
    ]) {
      const brand = resolveOrganizationBranding(settings, INSTALLATION, ENVIRONMENT);
      expect(brand.origens.cor, JSON.stringify(settings)).toBe("banco");
      expect(
        brand.motivos.filter((m) => m.origem === "organizacao"),
        `motivo emitido para ${JSON.stringify(settings)}`,
      ).toEqual([]);
    }
  });

  it("organization with INVALID hex crashes on installation and ISSUES reason", () => {
    const brand = resolveOrganizationBranding(
      { branding: { accent_hex: "vermelho" } },
      INSTALLATION,
      ENVIRONMENT,
    );
    expect(brand.origens.cor).toBe("banco");
    expect(brand.cor?.semente).toBe("#2563eb");
    const ofOrg = brand.motivos.filter((m) => m.origem === "organizacao");
    expect(ofOrg.map((m) => m.codigo)).toEqual(["semente_invalida"]);

    for (const m of ofOrg) expect(m.detalhe).not.toContain("#2563eb");
  });

  it("without organization and without installation, you are left with `.env` — the entire stack goes down", () => {
    const brand = resolveOrganizationBranding(null, null, ENVIRONMENT);
    expect(brand.origens).toEqual({ nome: "env", logoUrl: "padrao", cor: "env" });
    expect(brand.cor?.semente).toBe("#123456");
  });

  it("with the THREE floors speaking at the same time, the order is org > installation > env", () => {
    const everything = resolveOrganizationBranding(
      { branding: { app_name: "Loja da Ana", accent_hex: "#b3261e" } },
      INSTALLATION,
      ENVIRONMENT,
    );
    expect(everything.origens).toEqual({ nome: "organizacao", logoUrl: "banco", cor: "organizacao" });
    expect(everything.name).toBe("Loja da Ana");
    expect(everything.cor?.semente).toBe("#b3261e");


    const withoutOrg = resolveOrganizationBranding(null, INSTALLATION, ENVIRONMENT);
    expect(withoutOrg.origens).toEqual({ nome: "banco", logoUrl: "banco", cor: "banco" });
    expect(withoutOrg.cor?.semente).toBe("#2563eb");
  });
});

describe("read `settings.branding` without trusting anything", () => {
  it("jsonb that is not an object becomes `null`, without launching", () => {
    for (const lixo of [null, undefined, 42, "texto", [1, 2], { branding: 42 }, { branding: "azul" }, { branding: [1] }]) {
      expect(() => organizationBrandingFromSettings(lixo)).not.toThrow();
      expect(organizationBrandingFromSettings(lixo), JSON.stringify(lixo) ?? "undefined").toBeNull();
    }
  });

  it("wrong type field becomes `null`, does not go down to the derivation", () => {


    expect(
      organizationBrandingFromSettings({
        branding: { app_name: 7, accent_hex: { a: 1 }, logo_path: ["x"] },
      }),
    ).toEqual({ app_name: null, accent_hex: null, logo_path: null });
  });

  it("reads both fields and ignores what you don't know", () => {


    expect(
      organizationBrandingFromSettings({
        visibility_mode: "own",
        branding: {
          app_name: "Loja da Ana",
          accent_hex: "#b3261e",
          logo_path: "11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.png",
          logo_url: "https://x/y.svg",
          updated_by: "u",
        },
      }),
    ).toEqual({
      app_name: "Loja da Ana",
      accent_hex: "#b3261e",
      logo_path: "11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.png",
    });
  });
});

describe("the bypass cache ceiling", () => {

  const ruleIsolated = () => ({ ...PRODUCT_SCALE });

  const hexOf = (i: number) => `#${(0x110000 + i * 7).toString(16).padStart(6, "0").slice(-6)}`;

  const derivadaOf = (hex: string, rule: typeof PRODUCT_SCALE) =>
    resolveLayeredBranding([organizationLayer({ accent_hex: hex })], rule).cor?.derivada;

  it("the same seed reuses the derived object — ceiling void guard", () => {


    const rule = ruleIsolated();
    expect(derivadaOf("#14b8a6", rule)).toBe(derivadaOf("#14b8a6", rule));
  });

  it("the OLDEST seed falls out when the ceiling bursts", () => {
    const rule = ruleIsolated();
    const first = derivadaOf("#010101", rule);
    expect(first).toBeDefined();



    const sementes = new Set<string>();
    for (let i = 0; sementes.size < 64; i++) {
      const hex = hexOf(i);
      if (hex === "#010101") continue;
      sementes.add(hex);
      derivadaOf(hex, rule);
    }

    const after = derivadaOf("#010101", rule);
    expect(after, "a primeira semente sobreviveu ao teto — o `Map` não poda").not.toBe(first);


    expect(after).toEqual(deriveBranding("#010101", rule));
  });

  it("the most RECENT seed remains in the cache after eviction", () => {
    const rule = ruleIsolated();
    for (let i = 0; i < 64; i++) derivadaOf(hexOf(i), rule);
    const recent = derivadaOf("#fedcba", rule);
    expect(derivadaOf("#fedcba", rule)).toBe(recent);
  });
});
