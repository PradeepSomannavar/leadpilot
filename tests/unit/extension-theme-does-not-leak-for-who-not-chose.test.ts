import { describe, expect, it } from "vitest";

import { checkCompatibility } from "@/lib/extensions/manifest";
import {
  THEME_TOKEN_KEYS,
  extensionThemeCss,
  ORGANIZATION_THEME_SCOPE,
  themeContributionSchema,
  rawThemeRow,
  applicableTheme,
  type ExtensionTheme,
} from "@/lib/extensions/theme";

const themeMinimum: ExtensionTheme = {
  palette: "mist",
  claro: { "--color-bg": "#f6f6f4", "--color-accent-600": "#33475b" },
  escuro: { "--color-bg": "#11151c", "--color-accent-400": "#8fa8be" },
};

const allKeys = Object.fromEntries(
    THEME_TOKEN_KEYS.map((key) => [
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
) as ExtensionTheme["claro"];

const themeWithAllKeys: ExtensionTheme = {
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
    const output = extensionThemeCss(null);
    expect(output.css).toBeNull();
    expect(output.motivos).toEqual([]);
  });

  it("without any active extension, `temaAplicavel` returns null", () => {
    expect(applicableTheme([])).toBeNull();
  });

  it("a line that did not choose a palette does not become a candidate", () => {
    const row = {
      configuracao: { theme: undefined },
      contribuicao: { theme: themeMinimum },
    };
    expect(applicableTheme([row])).toBeNull();
  });

  it("the block that paints the product ONLY matches when the `[data-tema-extensao]` marker exists", () => {
    for (const [selector] of ORGANIZATION_THEME_SCOPE) {
      expect(selector).toContain("[data-tema-extensao]");
    }
  });

  it("choosing a theme applies the tokens to a block scoped by the marker", () => {
    const output = extensionThemeCss(themeMinimum);
    expect(output.css).not.toBeNull();
    expect(output.css).toContain("body:has([data-tema-extensao])");
    expect(output.css).toContain("[data-theme=\"dark\"] body:has([data-tema-extensao])");
    expect(output.css).toContain("--color-bg: #f6f6f4");
    expect(output.css).toContain("--color-accent-600: #33475b");
    expect(output.css).toContain("--color-bg: #11151c");
    expect(output.css).toContain("--color-accent-400: #8fa8be");
  });

  it("a theme with all the keys in the allowlist leaves in one piece", () => {
    const output = extensionThemeCss(themeWithAllKeys);
    expect(output.css).not.toBeNull();
    for (const key of THEME_TOKEN_KEYS) {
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
    expect(applicableTheme([row])).toBeNull();
  });

  it("two extensions disputing the topic apply NOTHING (it does not depend on the bank's order)", () => {
    const a = { configuracao: { theme: "mist" }, contribuicao: { theme: themeMinimum } };
    const b = {
      configuracao: { theme: "plum" },
      contribuicao: { theme: { ...themeMinimum, palette: "plum" } },
    };
    expect(applicableTheme([a, b])).toBeNull();
  });

  it("a single extension that offers the chosen palette applies the theme", () => {
    const row = { configuracao: { theme: "mist" }, contribuicao: { theme: themeMinimum } };
    expect(applicableTheme([row])).toEqual(themeMinimum);
  });
});

describe("theme hook — the manifest: key allowlist and shape ruler", () => {
  it("accepts a valid theme contribution", () => {
    expect(themeContributionSchema.safeParse(themeMinimum).success).toBe(true);
  });

  it("refuses a token OUTSIDE the allowlist in the name", () => {
    const result = themeContributionSchema.safeParse({
      palette: "mist",
      claro: { "--color-inventado": "#000000" },
      escuro: {},
    });
    expect(result.success).toBe(false);
  });

  it("refuses a value outside the shape ruler (precision in the middle of the hex, injectable)", () => {
    const result = themeContributionSchema.safeParse({
      palette: "mist",
      claro: { "--color-bg": "red; } body { background: url(x" },
      escuro: {},
    });
    expect(result.success).toBe(false);
  });

  it("refuses palette outside closed list", () => {
    const result = themeContributionSchema.safeParse({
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
    const row = rawThemeRow(rowSelect({ theme: "mist" }));
    expect(applicableTheme([row!])).toEqual(themeMinimum);
    expect(extensionThemeCss(applicableTheme([row!])).css).toContain("--color-bg: #f6f6f4");
  });

  it("the same applies when PostgREST embeds the artifact as an array", () => {
    const row = rawThemeRow(
      rowSelect({ theme: "mist" }, [
        { manifest: { contributions: { crm_cards: [], theme: themeMinimum } } },
      ]),
    );
    expect(applicableTheme([row!])).toEqual(themeMinimum);
  });

  it("without `theme` in the configuration, the line does not become a candidate", () => {
    expect(rawThemeRow(rowSelect({}))).toBeNull();
  });
});

describe("theme hook — light doesn't bleed into dark mode", () => {


  const onlyInLight: ExtensionTheme = {
    palette: "mist",
    claro: { "--color-bg": "#f6f6f4" },
    escuro: {},
  };

  it("CSS refuses a declared background token only in the clear", () => {
    const output = extensionThemeCss(onlyInLight);
    expect(output.css).toBeNull();
    expect(output.motivos[0]?.codigo).toBe("sem_par_no_escuro");
  });

  it("the manifesto rejects the same theme", () => {
    expect(themeContributionSchema.safeParse(onlyInLight).success).toBe(false);
  });

  it("a ramp stop only when clear passes — globals.css gives the same value in both themes", () => {
    const output = extensionThemeCss({
      palette: "mist",
      claro: { "--color-accent-600": "#33475b" },
      escuro: {},
    });
    expect(output.css).not.toBeNull();
  });
});
