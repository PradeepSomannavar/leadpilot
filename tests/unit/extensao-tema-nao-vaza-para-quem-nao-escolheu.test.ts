import { describe, expect, it } from "vitest";

import { checkCompatibility } from "@/lib/extensions/manifest";
import {
  CHAVES_DE_TOKEN_DO_TEMA,
  cssDaExtensaoDeTema,
  ESCOPO_DO_TEMA_DA_ORGANIZACAO,
  esquemaDaContribuicaoDeTema,
  linhaBrutaDeTema,
  temaAplicavel,
  type TemaDeExtensao,
} from "@/lib/extensions/tema";

const themeMinimum: TemaDeExtensao = {
  palette: "mist",
  claro: { "--color-bg": "#f6f6f4", "--color-accent-600": "#33475b" },
  escuro: { "--color-bg": "#11151c", "--color-accent-400": "#8fa8be" },
};

const allKeys = Object.fromEntries(
    CHAVES_DE_TOKEN_DO_TEMA.map((key) => [
      key,
      key.startsWith("--color-accent-") && key !== "--color-accent-soft"
        ? "#5a6130"
        : key === "--color-accent"
          ? "var(--color-accent-600)"
          : key === "--color-accent-fg"
            ? "#ffffff"
            : key === "--color-accent-soft"
              ? "var(--color-accent-100)"
              : "#f5f5ef",
    ]),
) as TemaDeExtensao["claro"];

const themeWithAllKeys: TemaDeExtensao = {
  palette: "olive",
  claro: allKeys,
  escuro: { ...allKeys, "--color-bg": "#141611" },
};

function subject(
  contributions: Parameters<typeof checkCompatibility>[0]["contributions"],
  perms: Parameters<typeof checkCompatibility>[0]["permissions"] = ["navigation.tasks"],
): Parameters<typeof checkCompatibility>[0] {
  return { host_api: { min: 1, max: 2 }, permissions: perms, contributions: contributions };
}

describe("theme hook — the OWNER condition", () => {
  it("whoever did not choose a theme receives `{ css: null }` — nothing changes", () => {
    const output = cssDaExtensaoDeTema(null);
    expect(output.css).toBeNull();
    expect(output.motivos).toEqual([]);
  });

  it("without any active extension, `temaAplicavel` returns null", () => {
    expect(temaAplicavel([])).toBeNull();
  });

  it("a line that did not choose a palette does not become a candidate", () => {
    const row = {
      configuracao: { theme: undefined },
      contribuicao: { theme: themeMinimum },
    };
    expect(temaAplicavel([row])).toBeNull();
  });

  it("the block that paints the product ONLY matches when the `[data-tema-extensao]` marker exists", () => {
    for (const [selector] of ESCOPO_DO_TEMA_DA_ORGANIZACAO) {
      expect(selector).toContain("[data-tema-extensao]");
    }
  });

  it("choosing a theme applies the tokens to a block scoped by the marker", () => {
    const output = cssDaExtensaoDeTema(themeMinimum);
    expect(output.css).not.toBeNull();
    expect(output.css).toContain("body:has([data-tema-extensao])");
    expect(output.css).toContain("[data-theme=\"dark\"] body:has([data-tema-extensao])");
    expect(output.css).toContain("--color-bg: #f6f6f4");
    expect(output.css).toContain("--color-accent-600: #33475b");
    expect(output.css).toContain("--color-bg: #11151c");
    expect(output.css).toContain("--color-accent-400: #8fa8be");
  });

  it("a theme with all the keys in the allowlist leaves in one piece", () => {
    const output = cssDaExtensaoDeTema(themeWithAllKeys);
    expect(output.css).not.toBeNull();
    for (const key of CHAVES_DE_TOKEN_DO_TEMA) {
      expect(output.css).toContain(`${key}:`);
    }
  });
});

describe("theme hook — concordance: bank × side of choice", () => {
  it("choosing a palette that NO active extension offers applies anything", () => {
    const row = {
      configuracao: { theme: "plum" },
      contribuicao: { theme: { ...themeMinimum, palette: "mist" } },
    };
    expect(temaAplicavel([row])).toBeNull();
  });

  it("two extensions disputing the topic apply NOTHING (it does not depend on the bank's order)", () => {
    const a = { configuracao: { theme: "mist" }, contribuicao: { theme: themeMinimum } };
    const b = {
      configuracao: { theme: "plum" },
      contribuicao: { theme: { ...themeMinimum, palette: "plum" } },
    };
    expect(temaAplicavel([a, b])).toBeNull();
  });

  it("a single extension that offers the chosen palette applies the theme", () => {
    const row = { configuracao: { theme: "mist" }, contribuicao: { theme: themeMinimum } };
    expect(temaAplicavel([row])).toEqual(themeMinimum);
  });
});

describe("theme hook — the manifest: key allowlist and shape ruler", () => {
  it("accepts a valid theme contribution", () => {
    expect(esquemaDaContribuicaoDeTema.safeParse(themeMinimum).success).toBe(true);
  });

  it("refuses a token OUTSIDE the allowlist in the name", () => {
    const result = esquemaDaContribuicaoDeTema.safeParse({
      palette: "mist",
      claro: { "--color-inventado": "#000000" },
      escuro: {},
    });
    expect(result.success).toBe(false);
  });

  it("refuses a value outside the shape ruler (precision in the middle of the hex, injectable)", () => {
    const result = esquemaDaContribuicaoDeTema.safeParse({
      palette: "mist",
      claro: { "--color-bg": "red; } body { background: url(x" },
      escuro: {},
    });
    expect(result.success).toBe(false);
  });

  it("refuses palette outside closed list", () => {
    const result = esquemaDaContribuicaoDeTema.safeParse({
      palette: "neon-matrix",
      claro: { "--color-bg": "#000000" },
      escuro: {},
    });
    expect(result.success).toBe(false);
  });

  it("theme contribution requires `theme.apply` permission in the manifest", () => {
    const ok = checkCompatibility(
      subject({ crm_cards: [], theme: themeMinimum }, ["theme.apply"]),
    );
    expect(ok.compatible).toBe(true);

    const withoutPermission = checkCompatibility(
      subject({ crm_cards: [], theme: themeMinimum }, ["navigation.tasks"]),
    );
    expect(withoutPermission.compatible).toBe(false);
    expect(withoutPermission.reason).toBe("permission_unsupported");
  });
});

describe("theme hook — the production path (layout select → CSS)", () => {


  function rowSelect(
    configuration: Record<string, unknown>,
    artefatos: unknown = { manifest: { contributions: { crm_cards: [], theme: themeMinimum } } },
  ) {
    return {
      configuration: { density: "comfortable", show_description: true, ...configuration },
      extension_installations: { extension_artifacts: artefatos },
    };
  }

  it("the chosen palette, read by select, applies the theme", () => {
    const row = linhaBrutaDeTema(rowSelect({ theme: "mist" }));
    expect(temaAplicavel([row!])).toEqual(themeMinimum);
    expect(cssDaExtensaoDeTema(temaAplicavel([row!])).css).toContain("--color-bg: #f6f6f4");
  });

  it("the same applies when PostgREST embeds the artifact as an array", () => {
    const row = linhaBrutaDeTema(
      rowSelect({ theme: "mist" }, [
        { manifest: { contributions: { crm_cards: [], theme: themeMinimum } } },
      ]),
    );
    expect(temaAplicavel([row!])).toEqual(themeMinimum);
  });

  it("without `theme` in the configuration, the line does not become a candidate", () => {
    expect(linhaBrutaDeTema(rowSelect({}))).toBeNull();
  });
});

describe("theme hook — light doesn't bleed into dark mode", () => {


  const onlyInLight: TemaDeExtensao = {
    palette: "mist",
    claro: { "--color-bg": "#f6f6f4" },
    escuro: {},
  };

  it("CSS refuses a declared background token only in the clear", () => {
    const output = cssDaExtensaoDeTema(onlyInLight);
    expect(output.css).toBeNull();
    expect(output.motivos[0]?.codigo).toBe("sem_par_no_escuro");
  });

  it("the manifesto rejects the same theme", () => {
    expect(esquemaDaContribuicaoDeTema.safeParse(onlyInLight).success).toBe(false);
  });

  it("a ramp stop only when clear passes — globals.css gives the same value in both themes", () => {
    const output = cssDaExtensaoDeTema({
      palette: "mist",
      claro: { "--color-accent-600": "#33475b" },
      escuro: {},
    });
    expect(output.css).not.toBeNull();
  });
});
