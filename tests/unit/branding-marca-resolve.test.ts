import { describe, expect, it } from "vitest";

import { deriveBranding } from "@/lib/branding/contraste";
import { PRODUCT_SCALE } from "@/lib/branding/regua-do-produto";
import {
  environmentLayer,
  resolveLayeredBranding,
  type BrandingLayer,
} from "@/lib/branding/resolve";
import {
  CURRENT_ALGORITHM,
  seedEnvelope,
  brandingColorSchema,
  CURRENT_FORMAT,
} from "@/lib/branding/schema";

const RULE = PRODUCT_SCALE;


const envelope = (patch: Record<string, unknown> = {}) => ({
  ...seedEnvelope("#2563eb"),
  ...patch,
});

const codes = (m: { motivos: readonly { codigo: string }[] }) =>
  m.motivos.map((x) => x.codigo);

describe("envelope — the shape of what is recorded", () => {
  it("guard INPUT and never EXIT", () => {
    expect(Object.keys(seedEnvelope("#2563eb")).sort()).toEqual([
      "algo",
      "format",
      "papel_da_semente",
      "semente_hex",
    ]);
  });

  it("normalizes hex when mounting", () => {
    expect(seedEnvelope("#ABC").semente_hex).toBe("#aabbcc");
    expect(seedEnvelope("  #2563EB  ").semente_hex).toBe("#2563eb");
  });

  it("does not launch when assembling from garbage — the resolver is the one who refuses", () => {


    expect(() => seedEnvelope("nao-e-hex")).not.toThrow();
    expect(seedEnvelope("nao-e-hex").semente_hex).toBe("nao-e-hex");
  });

  it("accept unknown key instead of throwing (the `.catchall`)", () => {
    const read = brandingColorSchema.safeParse(
      envelope({ campo_do_futuro: { qualquer: "coisa" } }),
    );
    expect(read.success).toBe(true);
  });
});

describe("resolver — never throws", () => {
  const hostis: unknown[] = [
    undefined,
    null,
    "",
    "#2563eb",
    0,
    [],
    {},
    { format: 1 },
    { format: "1", algo: 1, semente_hex: "#2563eb" },
    { format: 1, algo: 1, semente_hex: 42 },
    { format: 1, algo: 1, semente_hex: "javascript:alert(1)" },
    { format: 1, algo: 1, semente_hex: "#2563eb", papel_da_semente: 7 },
    { format: -1, algo: 0, semente_hex: "#2563eb" },
    { format: 1.5, algo: 1, semente_hex: "#2563eb" },
    { format: 99, algo: 99, semente_hex: "#2563eb", extra: [1, 2, 3] },
  ];

  it.each(hostis.map((v, i) => [i, v] as const))(
    "hostile input #%i returns valid tag instead of exception",
    (iLocal, color) => {
      const brand = resolveLayeredBranding([{ origem: "teste", cor: color }], RULE);
      expect(typeof brand.name).toBe("string");
      expect(brand.name.length).toBeGreaterThan(0);
    },
  );

  it("a seed that is not a hex becomes a reason, not an exception", () => {
    const brand = resolveLayeredBranding([{ origem: "teste", cor: envelope({ semente_hex: "roxo" }) }], RULE);
    expect(brand.cor).toBeNull();
    expect(codes(brand)).toEqual(["semente_invalida"]);
  });

  it("distinguishes invalid seed from malformed envelope", () => {
    const withoutField = resolveLayeredBranding(
      [{ origem: "teste", cor: { algo: 1, semente_hex: "#2563eb" } }],
      RULE,
    );
    expect(codes(withoutField)).toEqual(["envelope_malformado"]);
    expect(withoutField.motivos[0]?.detalhe).toContain("format");

    const ausente = resolveLayeredBranding([{ origem: "teste", cor: { format: 1, algo: 1 } }], RULE);
    expect(codes(ausente)).toEqual(["envelope_malformado"]);
    expect(ausente.motivos[0]?.detalhe).toContain("semente_hex");

    const typeWrong = resolveLayeredBranding(
      [{ origem: "teste", cor: envelope({ semente_hex: 42 }) }],
      RULE,
    );
    expect(codes(typeWrong)).toEqual(["envelope_malformado"]);

    const colorWrong = resolveLayeredBranding(
      [{ origem: "teste", cor: envelope({ semente_hex: "#zzz" }) }],
      RULE,
    );
    expect(codes(colorWrong)).toEqual(["semente_invalida"]);
  });
});

describe("version skew — today's code over tomorrow's data", () => {
  it("`algo` unknown continues painting, because what is recorded is ENTRANCE", () => {


    const color = {
      format: CURRENT_FORMAT,
      algo: 99,
      semente_hex: "#2563eb",
      papel_da_semente: "accent",
      contraste_alvo: { texto: 4.5 },
    };
    const brand = resolveLayeredBranding([{ origem: "futuro", cor: color }], RULE);



    expect(brand.cor?.derivada?.origemDaRampa).toBe("semente");
    expect(brand.cor?.semente).toBe("#2563eb");
    expect(brand.cor?.derivada?.rampa).toHaveLength(11);
    expect(codes(brand)).toContain("algoritmo_desconhecido");


    expect(brand.motivos.find((m) => m.codigo === "algoritmo_desconhecido")?.detalhe).toContain(
      String(CURRENT_ALGORITHM),
    );
  });

  it("`format` unknown falls into product standard, without launching", () => {
    const brand = resolveLayeredBranding([{ origem: "futuro", cor: envelope({ format: 99 }) }], RULE);
    expect(brand.cor).toBeNull();
    expect(codes(brand)).toEqual(["formato_desconhecido"]);
  });

  it("unknown paper does not paint, but maintains its identity", () => {
    const brand = resolveLayeredBranding(
      [{ origem: "futuro", cor: envelope({ papel_da_semente: "so_no_email" }) }],
      RULE,
    );
    expect(brand.cor?.derivada).toBeNull();
    expect(brand.cor?.semente).toBe("#2563eb");
    expect(codes(brand)).toEqual(["papel_desconhecido"]);
  });

  it("paper `marca` is identity without painting the interface", () => {
    const brand = resolveLayeredBranding(
      [{ origem: "env", cor: seedEnvelope("#2563eb", "marca") }],
      RULE,
    );
    expect(brand.cor?.derivada).toBeNull();
    expect(codes(brand)).toEqual(["papel_nao_pinta"]);
  });
});

describe("precedence BY FIELD", () => {
  const organization: BrandingLayer = {
    origem: "organizacao",
    logoUrl: "https://cdn.exemplo.com/org.svg",
  };
  const environment: BrandingLayer = environmentLayer({
    APP_NAME: "Revenda XPTO",
    APP_LOGO_URL: "https://cdn.exemplo.com/revenda.svg",
    APP_ACCENT_HEX: "#2563eb",
  });

  it("whoever defines only the logo keeps the name of the layer below", () => {
    const brand = resolveLayeredBranding([organization, environment], RULE);
    expect(brand.logoUrl).toBe("https://cdn.exemplo.com/org.svg");
    expect(brand.name).toBe("Revenda XPTO");
    expect(brand.origens).toEqual({ nome: "env", logoUrl: "organizacao", cor: "env" });
  });

  it("empty field does not count as defined", () => {


    const empty: BrandingLayer = { origem: "organizacao", nome: "   ", logoUrl: "" };
    const brand = resolveLayeredBranding([empty, environment], RULE);
    expect(brand.name).toBe("Revenda XPTO");
    expect(brand.origens.logoUrl).toBe("env");
  });

  it("broken color at the top falls into the valid color below, not the product", () => {


    const quebrada: BrandingLayer = { origem: "organizacao", cor: { format: 1 } };
    const brand = resolveLayeredBranding([quebrada, environment], RULE);
    expect(brand.origens.cor).toBe("env");
    expect(brand.cor?.semente).toBe("#2563eb");
    expect(codes(brand)).toContain("envelope_malformado");
  });

  it("without any layers, everything is the product standard", () => {
    const brand = resolveLayeredBranding([], RULE);
    expect(brand.name).toBe("DeskcommCRM");
    expect(brand.cor).toBeNull();
    expect(brand.origens).toEqual({ nome: "padrao", logoUrl: "padrao", cor: "padrao" });
    expect(brand.motivos).toEqual([]);
  });
});

describe(".env layer", () => {
  it("factory installation produces no reason", () => {


    for (const source of [{}, { APP_ACCENT_HEX: "" }, { APP_ACCENT_HEX: "   " }]) {
      const brand = resolveLayeredBranding([environmentLayer(source)], RULE);
      expect(brand.cor).toBeNull();
      expect(brand.motivos).toEqual([]);
    }
  });

  it("present and empty field on a layer that speaks of color TURNS motif", () => {


    const brand = resolveLayeredBranding([{ origem: "organizacao", cor: {} }], RULE);
    expect(codes(brand)).toEqual(["cor_ausente"]);
  });

  it("a hex in the .env becomes the envelope for today's version", () => {
    const layer = environmentLayer({ APP_ACCENT_HEX: "#F5C518" });
    expect(layer.cor).toEqual({
      format: CURRENT_FORMAT,
      algo: CURRENT_ALGORITHM,
      semente_hex: "#f5c518",
      papel_da_semente: "accent",
    });
  });
});

describe("diagnosis does not leak identity", () => {
  it("no reason carries the brand hex", () => {
    const sementes = ["#f5c518", "#808080", "#0f172a", "#dc2626"];
    for (const hex of sementes) {
      const brand = resolveLayeredBranding([environmentLayer({ APP_ACCENT_HEX: hex })], RULE);
      expect(brand.motivos.length).toBeGreaterThan(0);
      for (const m of brand.motivos) {
        expect(`${m.detalhe} ${m.alvo ?? ""}`).not.toContain(hex);
      }
    }
  });
});

describe("derivation memoization", () => {
  it("two resolutions from the same seed reuse the same derived object", () => {
    const a = resolveLayeredBranding([environmentLayer({ APP_ACCENT_HEX: "#14b8a6" })], RULE);
    const b = resolveLayeredBranding([environmentLayer({ APP_ACCENT_HEX: "#14b8a6" })], RULE);
    expect(a.cor?.derivada).toBe(b.cor?.derivada);
  });

  it("different rulers do not share cache", () => {


    const other = { ...RULE, claro: { ...RULE.claro } };
    const a = resolveLayeredBranding([environmentLayer({ APP_ACCENT_HEX: "#4b0082" })], RULE);
    const b = resolveLayeredBranding([environmentLayer({ APP_ACCENT_HEX: "#4b0082" })], other);
    expect(a.cor?.derivada).not.toBe(b.cor?.derivada);
    expect(a.cor?.derivada).toEqual(b.cor?.derivada);
  });

  it("cache returns the same as direct derivation (not an old copy)", () => {
    const direct = deriveBranding("#7c3aed", RULE);
    const byLayer = resolveLayeredBranding(
      [environmentLayer({ APP_ACCENT_HEX: "#7c3aed" })],
      RULE,
    );
    expect(byLayer.cor?.derivada).toEqual(direct);
  });
});
