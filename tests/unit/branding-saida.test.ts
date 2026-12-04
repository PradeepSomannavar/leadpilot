import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { bestForegroundOver } from "@/lib/branding/contraste";
import { stop } from "@/lib/branding/rampa";
import { PRODUCT_SCALE } from "@/lib/branding/regua-do-produto";


let answerOfOrganization: { data: unknown; error: unknown } = { data: null, error: null };

let customerExplode = false;

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    if (customerExplode) throw new Error("conexão recusada");
    return {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => answerOfOrganization,
          }),
        }),
      }),
    };
  },
}));

let rowOfInstallation: {
  app_name?: string | null;
  logo_url?: string | null;
  accent_hex?: string | null;
} | null = null;

vi.mock("@/lib/branding/instalacao", () => ({
  installationBranding: async () => rowOfInstallation,
}));


const ACCENT_OF_PRODUCT = stop(
  PRODUCT_SCALE.rampaDoProduto,
  PRODUCT_SCALE.claro.indices.accent,
);

async function load() {
  vi.resetModules();
  return import("@/lib/branding/saida");
}

beforeEach(() => {
  answerOfOrganization = { data: null, error: null };
  customerExplode = false;
  rowOfInstallation = null;
  vi.stubEnv("APP_NAME", "");
  vi.stubEnv("APP_ACCENT_HEX", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("MarcaDaSaida — the floor", () => {
  it("without a mark anywhere, returns the PRODUCT accent, read from the ruler", async () => {
    const { outputBranding: brandOfOutput } = await load();
    const brand = await brandOfOutput(null);

    expect(brand.accent).toBe(ACCENT_OF_PRODUCT);
    expect(brand.origens.cor).toBe("padrao");
  });

  it("the floor is the degree that the ruler declares as a clear accent, not a hex written here", async () => {
    expect(PRODUCT_SCALE.claro.indices.accent).toBe(6);
    expect(ACCENT_OF_PRODUCT).toBe(PRODUCT_SCALE.rampaDoProduto[6]);
  });

  it("the front of the accent is CALCULATED, never fixed white", async () => {
    const { outputBranding: brandOfOutput } = await load();


    rowOfInstallation = { accent_hex: "#f5c518" };

    const brand = await brandOfOutput(null);
    expect(brand.accentFg).toBe(bestForegroundOver(brand.accent));
    expect(["#000000", "#ffffff"]).toContain(brand.accentFg);
  });
});

describe("MarcaDaSaida — the two classes", () => {
  it("class B (without organization) resolves the INSTALLATION mark", async () => {
    const { outputBranding: brandOfOutput } = await load();
    rowOfInstallation = { app_name: "Vendas Turbo", accent_hex: "#2563eb" };

    const brand = await brandOfOutput(null);
    expect(brand.nome).toBe("Vendas Turbo");
    expect(brand.origens.nome).toBe("banco");
    expect(brand.accent).not.toBe(ACCENT_OF_PRODUCT);
  });

  it("divergence: name of the BANK wins over that of `.env` when both exist", async () => {
    const { outputBranding: brandOfOutput } = await load();
    rowOfInstallation = { app_name: "Marca Configurada na Tela", accent_hex: "#2563eb" };
    vi.stubEnv("APP_NAME", "Nome Velho do Arquivo");

    const brand = await brandOfOutput(null);
    expect(brand.nome).toBe("Marca Configurada na Tela");
    expect(brand.origens.nome).toBe("banco");
  });

  it("class A (with organization) puts the ORGANIZATION mark above the installation", async () => {
    const { outputBranding: brandOfOutput } = await load();
    rowOfInstallation = { app_name: "Vendas Turbo", accent_hex: "#2563eb" };
    answerOfOrganization = {
      data: { settings: { branding: { app_name: "Clínica Bem Viver" } } },
      error: null,
    };

    const brand = await brandOfOutput("11111111-1111-4111-8111-111111111111");
    expect(brand.nome).toBe("Clínica Bem Viver");
    expect(brand.origens.nome).toBe("organizacao");
    expect(brand.origens.cor).toBe("banco");
  });

  it("organization without its own brand inherits that of the reseller, without becoming a standard", async () => {
    const { outputBranding: brandOfOutput } = await load();
    rowOfInstallation = { app_name: "Vendas Turbo" };
    answerOfOrganization = { data: { settings: {} }, error: null };

    const brand = await brandOfOutput("11111111-1111-4111-8111-111111111111");
    expect(brand.nome).toBe("Vendas Turbo");
  });
});

describe("MarcaDaSaida — the theme is CLEAR, always", () => {
  it("returns the accent of the light theme, not the dark one", async () => {
    const { outputBranding: brandOfOutput } = await load();
    const semente = "#2563eb";
    rowOfInstallation = { accent_hex: semente };

    const brand = await brandOfOutput(null);

    const { deriveBranding: derivarBrand } = await import("@/lib/branding/contraste");
    const derivada = derivarBrand(semente, PRODUCT_SCALE);
    expect(brand.accent).toBe(derivada.claro.accent);
    expect(brand.accent).not.toBe(derivada.escuro.accent);
  });
});

describe("brandDaSaida — NEVER LAUNCHES", () => {

  it("bank out of air does not drop output — degrades to product standard", async () => {
    const { outputBranding: brandOfOutput } = await load();
    customerExplode = true;

    const brand = await brandOfOutput("11111111-1111-4111-8111-111111111111");
    expect(brand.nome).toBe("DeskcommCRM");
    expect(brand.accent).toBe(ACCENT_OF_PRODUCT);
    expect(brand.accentFg).toBe(bestForegroundOver(ACCENT_OF_PRODUCT));
  });

  it("PostgREST error when reading the organization does not launch, and the top mark is valid", async () => {
    const { outputBranding: brandOfOutput } = await load();
    rowOfInstallation = { app_name: "Vendas Turbo" };
    answerOfOrganization = { data: null, error: { code: "42P01", message: "relation missing" } };

    const brand = await brandOfOutput("11111111-1111-4111-8111-111111111111");


    expect(brand.nome).toBe("Vendas Turbo");
  });

  it("corrupted jsonb in settings does not launch", async () => {
    const { outputBranding: brandOfOutput } = await load();


    for (const settings of ["texto", 42, [], { branding: "isto era um objeto" }, null]) {
      answerOfOrganization = { data: { settings }, error: null };
      const brand = await brandOfOutput("11111111-1111-4111-8111-111111111111");
      expect(brand.nome).toBe("DeskcommCRM");
    }
  });

  it("Invalid hex engraved on the bank does not launch, and the color drops to that of the product", async () => {
    const { outputBranding: brandOfOutput } = await load();
    answerOfOrganization = {
      data: { settings: { branding: { app_name: "Acme", accent_hex: "azul-piscina" } } },
      error: null,
    };

    const brand = await brandOfOutput("11111111-1111-4111-8111-111111111111");


    expect(brand.nome).toBe("Acme");
    expect(brand.accent).toBe(ACCENT_OF_PRODUCT);
    expect(brand.origens.cor).toBe("padrao");
  });
});

describe("emailDeSuporte", () => {
  it("empty when no one has configured it — so the screen does not show any address", async () => {
    const original = process.env.SUPPORT_EMAIL;
    delete process.env.SUPPORT_EMAIL;
    const { supportEmail: emailOfSupport } = await load();
    expect(await emailOfSupport()).toBe("");
    if (original !== undefined) process.env.SUPPORT_EMAIL = original;
  });

  it("returns the operator's address, with no space around it", async () => {
    const original = process.env.SUPPORT_EMAIL;
    process.env.SUPPORT_EMAIL = "  ajuda@revenda.com.br  ";
    const { supportEmail: emailOfSupport } = await load();
    expect(await emailOfSupport()).toBe("ajuda@revenda.com.br");
    if (original === undefined) delete process.env.SUPPORT_EMAIL;
    else process.env.SUPPORT_EMAIL = original;
  });
});
