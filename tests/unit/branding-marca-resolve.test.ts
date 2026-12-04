import { describe, expect, it } from "vitest";

import { derivarMarca } from "@/lib/branding/contraste";
import { REGUA_DO_PRODUTO } from "@/lib/branding/regua-do-produto";
import {
  camadaDoAmbiente,
  resolverMarca,
  type CamadaDeMarca,
} from "@/lib/branding/resolve";
import {
  ALGORITMO_ATUAL,
  envelopeDeSemente,
  esquemaDaCorDaMarca,
  FORMATO_ATUAL,
} from "@/lib/branding/schema";

const RULE = REGUA_DO_PRODUTO;


const envelope = (patch: Record<string, unknown> = {}) => ({
  ...envelopeDeSemente("#2563eb"),
  ...patch,
});

const codes = (m: { motivos: readonly { codigo: string }[] }) =>
  m.motivos.map((x) => x.codigo);

describe("envelope — the shape of what is recorded", () => {
  it("guard INPUT and never EXIT", () => {
    expect(Object.keys(envelopeDeSemente("#2563eb")).sort()).toEqual([
      "algo",
      "format",
      "papel_da_semente",
      "semente_hex",
    ]);
  });

  it("normalizes hex when mounting", () => {
    expect(envelopeDeSemente("#ABC").semente_hex).toBe("#aabbcc");
    expect(envelopeDeSemente("  #2563EB  ").semente_hex).toBe("#2563eb");
  });

  it("does not launch when assembling from garbage — the resolver is the one who refuses", () => {


    expect(() => envelopeDeSemente("nao-e-hex")).not.toThrow();
    expect(envelopeDeSemente("nao-e-hex").semente_hex).toBe("nao-e-hex");
  });

  it("accept unknown key instead of throwing (the `.catchall`)", () => {
    const read = esquemaDaCorDaMarca.safeParse(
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
      const brand = resolverMarca([{ origem: "teste", cor: color }], RULE);
      expect(typeof brand.name).toBe("string");
      expect(brand.name.length).toBeGreaterThan(0);
    },
  );

  it("a seed that is not a hex becomes a reason, not an exception", () => {
    const brand = resolverMarca([{ origem: "teste", cor: envelope({ semente_hex: "roxo" }) }], RULE);
    expect(brand.cor).toBeNull();
    expect(codes(brand)).toEqual(["semente_invalida"]);
  });

  it("distinguishes invalid seed from malformed envelope", () => {
    const withoutField = resolverMarca(
      [{ origem: "teste", cor: { algo: 1, semente_hex: "#2563eb" } }],
      RULE,
    );
    expect(codes(withoutField)).toEqual(["envelope_malformado"]);
    expect(withoutField.motivos[0]?.detalhe).toContain("format");

    const ausente = resolverMarca([{ origem: "teste", cor: { format: 1, algo: 1 } }], RULE);
    expect(codes(ausente)).toEqual(["envelope_malformado"]);
    expect(ausente.motivos[0]?.detalhe).toContain("semente_hex");

    const typeWrong = resolverMarca(
      [{ origem: "teste", cor: envelope({ semente_hex: 42 }) }],
      RULE,
    );
    expect(codes(typeWrong)).toEqual(["envelope_malformado"]);

    const colorWrong = resolverMarca(
      [{ origem: "teste", cor: envelope({ semente_hex: "#zzz" }) }],
      RULE,
    );
    expect(codes(colorWrong)).toEqual(["semente_invalida"]);
  });
});

describe("version skew — today's code over tomorrow's data", () => {
  it("`algo` unknown continues painting, because what is recorded is ENTRANCE", () => {


    const color = {
      format: FORMATO_ATUAL,
      algo: 99,
      semente_hex: "#2563eb",
      papel_da_semente: "accent",
      contraste_alvo: { texto: 4.5 },
    };
    const brand = resolverMarca([{ origem: "futuro", cor: color }], RULE);



    expect(brand.cor?.derivada?.origemDaRampa).toBe("semente");
    expect(brand.cor?.semente).toBe("#2563eb");
    expect(brand.cor?.derivada?.rampa).toHaveLength(11);
    expect(codes(brand)).toContain("algoritmo_desconhecido");


    expect(brand.motivos.find((m) => m.codigo === "algoritmo_desconhecido")?.detalhe).toContain(
      String(ALGORITMO_ATUAL),
    );
  });

  it("`format` unknown falls into product standard, without launching", () => {
    const brand = resolverMarca([{ origem: "futuro", cor: envelope({ format: 99 }) }], RULE);
    expect(brand.cor).toBeNull();
    expect(codes(brand)).toEqual(["formato_desconhecido"]);
  });

  it("unknown paper does not paint, but maintains its identity", () => {
    const brand = resolverMarca(
      [{ origem: "futuro", cor: envelope({ papel_da_semente: "so_no_email" }) }],
      RULE,
    );
    expect(brand.cor?.derivada).toBeNull();
    expect(brand.cor?.semente).toBe("#2563eb");
    expect(codes(brand)).toEqual(["papel_desconhecido"]);
  });

  it("paper `marca` is identity without painting the interface", () => {
    const brand = resolverMarca(
      [{ origem: "env", cor: envelopeDeSemente("#2563eb", "marca") }],
      RULE,
    );
    expect(brand.cor?.derivada).toBeNull();
    expect(codes(brand)).toEqual(["papel_nao_pinta"]);
  });
});

describe("precedence BY FIELD", () => {
  const organization: CamadaDeMarca = {
    origem: "organizacao",
    logoUrl: "https://cdn.exemplo.com/org.svg",
  };
  const environment: CamadaDeMarca = camadaDoAmbiente({
    APP_NAME: "Revenda XPTO",
    APP_LOGO_URL: "https://cdn.exemplo.com/revenda.svg",
    APP_ACCENT_HEX: "#2563eb",
  });

  it("whoever defines only the logo keeps the name of the layer below", () => {
    const brand = resolverMarca([organization, environment], RULE);
    expect(brand.logoUrl).toBe("https://cdn.exemplo.com/org.svg");
    expect(brand.name).toBe("Revenda XPTO");
    expect(brand.origens).toEqual({ nome: "env", logoUrl: "organizacao", cor: "env" });
  });

  it("empty field does not count as defined", () => {


    const empty: CamadaDeMarca = { origem: "organizacao", nome: "   ", logoUrl: "" };
    const brand = resolverMarca([empty, environment], RULE);
    expect(brand.name).toBe("Revenda XPTO");
    expect(brand.origens.logoUrl).toBe("env");
  });

  it("broken color at the top falls into the valid color below, not the product", () => {


    const quebrada: CamadaDeMarca = { origem: "organizacao", cor: { format: 1 } };
    const brand = resolverMarca([quebrada, environment], RULE);
    expect(brand.origens.cor).toBe("env");
    expect(brand.cor?.semente).toBe("#2563eb");
    expect(codes(brand)).toContain("envelope_malformado");
  });

  it("without any layers, everything is the product standard", () => {
    const brand = resolverMarca([], RULE);
    expect(brand.name).toBe("DeskcommCRM");
    expect(brand.cor).toBeNull();
    expect(brand.origens).toEqual({ nome: "padrao", logoUrl: "padrao", cor: "padrao" });
    expect(brand.motivos).toEqual([]);
  });
});

describe(".env layer", () => {
  it("factory installation produces no reason", () => {


    for (const source of [{}, { APP_ACCENT_HEX: "" }, { APP_ACCENT_HEX: "   " }]) {
      const brand = resolverMarca([camadaDoAmbiente(source)], RULE);
      expect(brand.cor).toBeNull();
      expect(brand.motivos).toEqual([]);
    }
  });

  it("present and empty field on a layer that speaks of color TURNS motif", () => {


    const brand = resolverMarca([{ origem: "organizacao", cor: {} }], RULE);
    expect(codes(brand)).toEqual(["cor_ausente"]);
  });

  it("a hex in the .env becomes the envelope for today's version", () => {
    const layer = camadaDoAmbiente({ APP_ACCENT_HEX: "#F5C518" });
    expect(layer.cor).toEqual({
      format: FORMATO_ATUAL,
      algo: ALGORITMO_ATUAL,
      semente_hex: "#f5c518",
      papel_da_semente: "accent",
    });
  });
});

describe("diagnosis does not leak identity", () => {
  it("no reason carries the brand hex", () => {
    const sementes = ["#f5c518", "#808080", "#0f172a", "#dc2626"];
    for (const hex of sementes) {
      const brand = resolverMarca([camadaDoAmbiente({ APP_ACCENT_HEX: hex })], RULE);
      expect(brand.motivos.length).toBeGreaterThan(0);
      for (const m of brand.motivos) {
        expect(`${m.detalhe} ${m.alvo ?? ""}`).not.toContain(hex);
      }
    }
  });
});

describe("derivation memoization", () => {
  it("two resolutions from the same seed reuse the same derived object", () => {
    const a = resolverMarca([camadaDoAmbiente({ APP_ACCENT_HEX: "#14b8a6" })], RULE);
    const b = resolverMarca([camadaDoAmbiente({ APP_ACCENT_HEX: "#14b8a6" })], RULE);
    expect(a.cor?.derivada).toBe(b.cor?.derivada);
  });

  it("different rulers do not share cache", () => {


    const other = { ...RULE, claro: { ...RULE.claro } };
    const a = resolverMarca([camadaDoAmbiente({ APP_ACCENT_HEX: "#4b0082" })], RULE);
    const b = resolverMarca([camadaDoAmbiente({ APP_ACCENT_HEX: "#4b0082" })], other);
    expect(a.cor?.derivada).not.toBe(b.cor?.derivada);
    expect(a.cor?.derivada).toEqual(b.cor?.derivada);
  });

  it("cache returns the same as direct derivation (not an old copy)", () => {
    const direct = derivarMarca("#7c3aed", RULE);
    const byLayer = resolverMarca(
      [camadaDoAmbiente({ APP_ACCENT_HEX: "#7c3aed" })],
      RULE,
    );
    expect(byLayer.cor?.derivada).toEqual(direct);
  });
});
