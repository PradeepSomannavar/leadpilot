import { describe, expect, it } from "vitest";

import {
  motivoDoFallback,
  precisaSemear,
  sementeDoAmbiente,
  type LinhaDaMarca,
} from "@/lib/branding/instalacao";
import { REGUA_DO_PRODUTO } from "@/lib/branding/regua-do-produto";
import {
  camadaDaInstalacao,
  camadaDoAmbiente,
  resolverMarca,
} from "@/lib/branding/resolve";

const RULE = REGUA_DO_PRODUTO;


function row(patch: Partial<LinhaDaMarca> = {}): LinhaDaMarca {
  return {
    app_name: null,
    logo_url: null,
    accent_hex: null,
    show_powered_by: true,
    seeded_from_env: true,
    fallback_at: null,
    fallback_reason: null,
    ...patch,
  };
}

describe("o que o `.env` promove", () => {
  it("an environment without any brand does not promote anything", () => {
    expect(sementeDoAmbiente({})).toBeNull();
    expect(sementeDoAmbiente({ APP_NAME: "", APP_LOGO_URL: "", APP_ACCENT_HEX: "" })).toBeNull();
    expect(sementeDoAmbiente({ APP_NAME: "   " })).toBeNull();
  });

  it("promotes only what exists, and the rest remains null", () => {
    expect(sementeDoAmbiente({ APP_NAME: "  Revenda XPTO  " })).toEqual({
      app_name: "Revenda XPTO",
      logo_url: null,
      accent_hex: null,
    });
  });

  it("NORMALIZE the hex before recording", () => {
    expect(sementeDoAmbiente({ APP_ACCENT_HEX: "#FFF" })?.accent_hex).toBe("#ffffff");
    expect(sementeDoAmbiente({ APP_ACCENT_HEX: " #2563EB " })?.accent_hex).toBe("#2563eb");
  });

  it("invalid hex is NOT promoted, but the rest of the tag is", () => {
    const semente = sementeDoAmbiente({ APP_NAME: "Revenda XPTO", APP_ACCENT_HEX: "azul" });
    expect(semente).toEqual({ app_name: "Revenda XPTO", logo_url: null, accent_hex: null });
  });

  it("invalid hex ALONE does not generate any seed", () => {
    expect(sementeDoAmbiente({ APP_ACCENT_HEX: "#gg0011" })).toBeNull();
  });
});

describe("When to sow (and when NOT)", () => {
  const semente = { app_name: "Revenda XPTO", logo_url: null, accent_hex: "#2563eb" };

  it("missing row with seed → insert", () => {
    expect(precisaSemear(null, semente)).toBe("inserir");
  });

  it("without seed nothing can be done, not even when the line does not exist", () => {


    expect(precisaSemear(null, null)).toBe("nao");
    expect(precisaSemear(row(), null)).toBe("nao");
  });

  it("seeded and EMPTY line → complete", () => {
    expect(precisaSemear(row({ seeded_from_env: true }), semente)).toBe("completar");
  });

  it("row sown and FILLED is not sown again", () => {
    expect(precisaSemear(row({ app_name: "Já Tem" }), semente)).toBe("nao");


    expect(precisaSemear(row({ logo_url: "https://x.test/l.svg" }), semente)).toBe("nao");
  });

  it("EMPTY HUMAN LINE IS NEVER SOWN — this is what protects those who erased it on purpose", () => {
    expect(precisaSemear(row({ seeded_from_env: false }), semente)).toBe("nao");
  });
});

describe("what counts as FALLBACK (and what is just noise)", () => {
  it("for no reason, there is no alarm", () => {
    expect(motivoDoFallback([])).toBeNull();
  });

  it("MOTION reason does not trigger the alarm", () => {


    expect(
      motivoDoFallback([
        { codigo: "accent_deslocado", alvo: "--color-accent" },
        { codigo: "semantica_deslocada", alvo: "--color-success" },
        { codigo: "marca_acromatica", alvo: null },
      ]),
    ).toBeNull();
  });

  it("`accent_sem_contraste_possivel` is NOT fallback — it is degradation", () => {


    expect(motivoDoFallback([{ codigo: "accent_sem_contraste_possivel", alvo: null }])).toBeNull();
  });

  it("declared phase debt is not the operator's fault", () => {


    expect(motivoDoFallback([{ codigo: "token_nao_serializado", alvo: "--color-success" }])).toBeNull();
  });

  it("`algoritmo_desconhecido` is not fallback — it is exactly rollback working", () => {
    expect(motivoDoFallback([{ codigo: "algoritmo_desconhecido", alvo: null }])).toBeNull();
  });

  it("refusal of serialization lights up, with the target next", () => {
    expect(
      motivoDoFallback([{ codigo: "valor_fora_da_allowlist", alvo: "--color-accent" }]),
    ).toBe("valor_fora_da_allowlist@--color-accent");
  });

  it("refusal of resolution lights up", () => {
    expect(motivoDoFallback([{ codigo: "semente_invalida", alvo: null }])).toBe(
      "semente_invalida",
    );
  });

  it("joins the orderly refusals without repeating, ignoring the noise around", () => {
    expect(
      motivoDoFallback([
        { codigo: "semantica_deslocada", alvo: "--color-success" },
        { codigo: "valor_fora_da_allowlist", alvo: "--color-accent" },
        { codigo: "envelope_malformado", alvo: null },
        { codigo: "valor_fora_da_allowlist", alvo: "--color-accent" },
      ]),
    ).toBe("envelope_malformado, valor_fora_da_allowlist@--color-accent");
  });

  it("no brand hex enters the motif", () => {
    const reason = motivoDoFallback([
      { codigo: "valor_fora_da_allowlist", alvo: "--color-accent" },
      { codigo: "semente_invalida", alvo: null },
    ]);
    expect(reason).not.toMatch(/#[0-9a-fA-F]{3,8}/);
  });

  it("cuts giant motif instead of leaving `text` homeless", () => {
    const many = Array.from({ length: 200 }, (_, i) => ({
      codigo: "valor_fora_da_allowlist",
      alvo: `--color-token-numero-${i}`,
    }));
    const reason = motivoDoFallback(many);
    expect(reason).not.toBeNull();
    expect(reason!.length).toBeLessThanOrEqual(500);
    expect(reason!.endsWith("…")).toBe(true);
  });
});

describe("the bank layer within the precedence", () => {
  const environment = camadaDoAmbiente({
    APP_NAME: "Revenda XPTO",
    APP_LOGO_URL: "https://cdn.exemplo.com/revenda.svg",
    APP_ACCENT_HEX: "#2563eb",
  });

  it("absent bank DOES NOT delete the `.env` — it is the rollback safety net", () => {


    const brand = resolverMarca([camadaDaInstalacao(null), environment], RULE);
    expect(brand.name).toBe("Revenda XPTO");
    expect(brand.origens).toEqual({ nome: "env", logoUrl: "env", cor: "env" });
    expect(brand.cor?.semente).toBe("#2563eb");
  });

  it("bank beats `.env` when it has something to say", () => {
    const brand = resolverMarca(
      [camadaDaInstalacao({ app_name: "Clínica Sant'Ana", accent_hex: "#7f8c3a" }), environment],
      RULE,
    );
    expect(brand.name).toBe("Clínica Sant'Ana");
    expect(brand.cor?.semente).toBe("#7f8c3a");
    expect(brand.origens).toEqual({ nome: "banco", logoUrl: "env", cor: "banco" });
  });

  it("precedence is BY FIELD: bank with only name maintains the `.env` logo", () => {
    const brand = resolverMarca([camadaDaInstalacao({ app_name: "Só o Nome" }), environment], RULE);
    expect(brand.name).toBe("Só o Nome");
    expect(brand.logoUrl).toBe("https://cdn.exemplo.com/revenda.svg");
    expect(brand.origens.cor).toBe("env");
  });

  it("line sown without color does not emit `cor_ausente`", () => {
    const brand = resolverMarca(
      [camadaDaInstalacao({ app_name: "Sem Cor", accent_hex: "" })],
      RULE,
    );
    expect(brand.motivos.map((m) => m.codigo)).toEqual([]);
    expect(brand.cor).toBeNull();
  });

  it("BROKEN color on the bench falls into the color of the `.env`, not the product", () => {
    const brand = resolverMarca([camadaDaInstalacao({ accent_hex: "azul" }), environment], RULE);
    expect(brand.cor?.semente).toBe("#2563eb");
    expect(brand.origens.cor).toBe("env");
    expect(brand.motivos.map((m) => m.codigo)).toContain("semente_invalida");
  });

  it("a color rejected in the bank becomes recordable FALLBACK", () => {
    const brand = resolverMarca([camadaDaInstalacao({ accent_hex: "azul" })], RULE);
    expect(motivoDoFallback(brand.motivos)).toBe("semente_invalida");
  });
});
