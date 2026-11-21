import { afterEach, describe, expect, it, vi } from "vitest";

import { cssDaMarca } from "@/lib/branding/css";
import { motivoDoFallback, registrarEstadoDaMarca } from "@/lib/branding/instalacao";
import { REGUA_DO_PRODUTO } from "@/lib/branding/regua-do-produto";
import { camadaDoAmbiente, resolverMarca } from "@/lib/branding/resolve";
import { platformBrandingSchema } from "@/lib/schemas/settings";

function fallbackDoAmbiente(APP_ACCENT_HEX: string): string | null {
  const marca = resolverMarca([camadaDoAmbiente({ APP_ACCENT_HEX })], REGUA_DO_PRODUTO);
  const { motivos } = cssDaMarca(marca.cor);
  return motivoDoFallback([...marca.motivos, ...motivos]);
}

describe("`fallback_at` pelo `.env` — o caminho que existe", () => {
  it("(a) hex torto no `.env` acende o alarme com o motivo certo", () => {
    // As quatro formas que uma pessoa de fato digita: nome de cor, dígito fora
    // do alfabeto hex, sintaxe de CSS, e um dígito a menos.
    for (const valor of ["verde", "#GG0000", "rgb(0,255,0)", "#12345"]) {
      expect(fallbackDoAmbiente(valor), `APP_ACCENT_HEX=${valor}`).toBe("semente_invalida");
    }
  });

  it("(b) cor boa NÃO acende — o alarme apaga, que é a outra metade do laço", () => {
    const marca = resolverMarca(
      [camadaDoAmbiente({ APP_ACCENT_HEX: "#0b3d2e" })],
      REGUA_DO_PRODUTO,
    );
    expect(marca.motivos.length).toBeGreaterThan(0);
    expect(fallbackDoAmbiente("#0b3d2e")).toBeNull();

    // Chave declarada e vazia é o estado de fábrica do `install.sh`, não defeito.
    expect(fallbackDoAmbiente("")).toBeNull();
    expect(fallbackDoAmbiente("   ")).toBeNull();
  });

  it("(c) hex sem cerquilha pinta e não acende — tolerância deliberada", () => {
    const marca = resolverMarca(
      [camadaDoAmbiente({ APP_ACCENT_HEX: "0ea5e9" })],
      REGUA_DO_PRODUTO,
    );
    expect(marca.cor?.semente).toBe("#0ea5e9");
    expect(marca.origens.cor).toBe("env");
    expect(fallbackDoAmbiente("0ea5e9")).toBeNull();
  });
});

describe("a porta de entrada — `lib/env.ts` não valida a forma da cor", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("(a2) o schema do ambiente aceita o hex torto, e é isso que torna (a) alcançável", async () => {
    vi.resetModules();
    vi.stubEnv("APP_ACCENT_HEX", "verde");
    const { env } = await import("@/lib/env");
    expect(env.APP_ACCENT_HEX).toBe("verde");

    // A ponta a ponta: o valor que o schema deixou passar é o mesmo que
    // `app/layout.tsx:58` entrega a `camadaDoAmbiente(env)`.
    expect(fallbackDoAmbiente(env.APP_ACCENT_HEX)).toBe("semente_invalida");
  });
});

describe("`fallback_at` pela tela — o caminho que não existe", () => {
  it("(d) a Server Action recusa o hex torto antes de qualquer escrita", () => {
    for (const valor of ["verde", "#GG0000", "rgb(0,255,0)", "#12345"]) {
      const lido = platformBrandingSchema.safeParse({
        app_name: "Revenda XPTO",
        logo_url: null,
        accent_hex: valor,
        accent_dark_hex: null,
        show_powered_by: true,
      });
      expect(lido.success, `accent_hex=${valor} deveria ser recusado`).toBe(false);
    }
    // Controle positivo: o schema não recusa tudo.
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

describe("gravar o estado sem linha", () => {
  it("(e) `registrarEstadoDaMarca(null, motivo)` volta sem gravar e sem lançar", async () => {
    await expect(registrarEstadoDaMarca(null, "semente_invalida")).resolves.toBeUndefined();
    await expect(registrarEstadoDaMarca(null, null)).resolves.toBeUndefined();
  });
});
