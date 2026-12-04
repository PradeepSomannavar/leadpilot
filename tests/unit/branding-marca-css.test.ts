import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  brandingCss,
  INSTALLATION_SCOPE,
  ORGANIZATION_SCOPE,
} from "@/lib/branding/css";
import { deriveBranding } from "@/lib/branding/contraste";
import { GRADES } from "@/lib/branding/rampa";
import { PRODUCT_SCALE } from "@/lib/branding/regua-do-produto";
import { environmentLayer, resolveLayeredBranding, type ResolvedColor } from "@/lib/branding/resolve";

const ROOT = process.cwd();
const RULE = PRODUCT_SCALE;


const SEMENTES = [
  "#0f172a", "#f5c518", "#ffffff", "#000000", "#808080", "#dc2626", "#22c55e",
  "#f59e0b", "#2563eb", "#14b8a6", "#4b0082", "#e11d48", "#7c3aed", "#1a1f36",
  "#fafafa", "#506d48",
] as const;

const colorOf = (hex: string): ResolvedColor => {
  const color = resolveLayeredBranding([environmentLayer({ APP_ACCENT_HEX: hex })], RULE).cor;
  if (!color) throw new Error(`fixture ${hex} não resolveu — o teste mediria nada`);
  return color;
};


function readBlocks(css: string): Record<string, Record<string, string>> {
  const output: Record<string, Record<string, string>> = {};
  for (const bruto of css.split("}")) {
    const opens = bruto.indexOf("{");
    if (opens === -1) continue;
    const selector = bruto.slice(0, opens).trim();
    const decls: Record<string, string> = {};
    for (const row of bruto.slice(opens + 1).split(";")) {
      const cut = row.indexOf(":");
      if (cut === -1) continue;
      decls[row.slice(0, cut).trim()] = row.slice(cut + 1).trim();
    }
    output[selector] = decls;
  }
  return output;
}


function filesOfSource(): string[] {
  const output: string[] = [];
  const runs = (rel: string) => {
    for (const entry of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
      const child = `${rel}/${entry.name}`;
      if (entry.isDirectory()) runs(child);
      else if (/\.tsx?$/.test(entry.name)) output.push(child);
    }
  };
  for (const root of ["app", "components", "lib"]) runs(root);
  return output;
}

describe("serialization — the two blocks", () => {
  it("emits `:root:root` and `:root:root[data-theme=\"dark\"]`, in this form", () => {
    const { css } = brandingCss(colorOf("#2563eb"));
    expect(Object.keys(readBlocks(css ?? ""))).toEqual([
      ":root:root",
      ':root:root[data-theme="dark"]',
    ]);
  });

  it("both blocks declare EXACTLY the same set of tokens", () => {
    for (const hex of SEMENTES) {
      const blocks = readBlocks(brandingCss(colorOf(hex)).css ?? "");
      const light = Object.keys(blocks[":root:root"] ?? {}).sort();
      const dark = Object.keys(blocks[':root:root[data-theme="dark"]'] ?? {}).sort();
      expect(light, hex).toEqual(dark);
      expect(light.length, hex).toBeGreaterThan(0);
    }
  });

  it("issues the entire ramp, accent roles and identity", () => {
    const blocks = readBlocks(brandingCss(colorOf("#2563eb")).css ?? "");
    const light = blocks[":root:root"] ?? {};
    expect(Object.keys(light).sort()).toEqual(
      [
        "--color-brand",
        ...GRADES.map((g) => `--color-accent-${g}`),
        "--color-accent",
        "--color-accent-fg",
        "--color-accent-hover",
        "--color-accent-soft",
      ].sort(),
    );
    expect(light["--color-brand"]).toBe("#2563eb");
  });

  it("the value per theme differs — otherwise the alternation would be dead", () => {


    const blocks = readBlocks(brandingCss(colorOf("#2563eb")).css ?? "");
    expect(blocks[":root:root"]?.["--color-accent"]).not.toBe(
      blocks[':root:root[data-theme="dark"]']?.["--color-accent"],
    );
  });

  it("achromatic mark still emits `--color-brand`", () => {


    for (const hex of ["#808080", "#ffffff", "#000000"]) {
      const blocks = readBlocks(brandingCss(colorOf(hex)).css ?? "");
      expect(blocks[":root:root"]?.["--color-brand"], hex).toBe(hex);
    }
  });

  it("without configured color it doesn't inject anything, and this is not a failure", () => {
    expect(brandingCss(null)).toEqual({ css: null, motivos: [] });
  });

  it("seed that does not paint only emits identity", () => {
    const color: ResolvedColor = { semente: "#2563eb", papel: "marca", derivada: null };
    const blocks = readBlocks(brandingCss(color).css ?? "");
    expect(Object.keys(blocks[":root:root"] ?? {})).toEqual(["--color-brand"]);
  });
});

describe("the scope of the organization", () => {
  const LIGHT = ORGANIZATION_SCOPE[0][0];
  const DARK = ORGANIZATION_SCOPE[1][0];

  it("emits the exact two selectors, anchored to the <body>", () => {
    const { css } = brandingCss(colorOf("#2563eb"), ORGANIZATION_SCOPE);
    expect(Object.keys(readBlocks(css ?? ""))).toEqual([
      "body:has([data-marca-org])",
      '[data-theme="dark"] body:has([data-marca-org])',
    ]);
  });

  it("no organization selector matches <html>", () => {
    for (const [selector] of ORGANIZATION_SCOPE) {
      expect(selector, selector).not.toContain(":root");
      expect(/(^|\s)body\b/.test(selector), selector).toBe(true);
    }
  });

  it("the dark gate is a DESCENDANT combiner, not a compound", () => {
    expect(DARK).not.toMatch(/body\[data-theme/);
    expect(DARK).toMatch(/\[data-theme="dark"\]\s+body/);
  });

  it("the default remains the scope of the installation", () => {
    const withoutArgument = brandingCss(colorOf("#2563eb")).css;
    expect(withoutArgument).toBe(brandingCss(colorOf("#2563eb"), INSTALLATION_SCOPE).css);
    expect(withoutArgument?.startsWith(":root:root {\n")).toBe(true);
  });

  it("only the selector changes — the declarations are identical in both scopes", () => {
    for (const hex of SEMENTES) {
      const installation = readBlocks(brandingCss(colorOf(hex), INSTALLATION_SCOPE).css ?? "");
      const organization = readBlocks(brandingCss(colorOf(hex), ORGANIZATION_SCOPE).css ?? "");
      expect(Object.values(organization), hex).toEqual(Object.values(installation));
    }
  });

  it("both blocks of the organization declare the same set of tokens", () => {
    for (const hex of SEMENTES) {
      const blocks = readBlocks(brandingCss(colorOf(hex), ORGANIZATION_SCOPE).css ?? "");
      const light = Object.keys(blocks[LIGHT] ?? {}).sort();
      const dark = Object.keys(blocks[DARK] ?? {}).sort();
      expect(light, hex).toEqual(dark);
      expect(light.length, hex).toBeGreaterThan(0);
    }
  });

  it("the value per theme also differs depending on the scope of the organization", () => {


    const blocks = readBlocks(brandingCss(colorOf("#2563eb"), ORGANIZATION_SCOPE).css ?? "");
    expect(blocks[LIGHT]?.["--color-accent"]).not.toBe(blocks[DARK]?.["--color-accent"]);
  });

  it("the allowlist is valid in the new scope", () => {


    const derivada = deriveBranding("#506d48", RULE);
    const forjada: ResolvedColor = {
      semente: "#506d48",
      papel: "accent",
      derivada: { ...derivada, claro: { ...derivada.claro, accentSoft: "#fff; } body { x: 1" } },
    };
    expect(brandingCss(forjada, ORGANIZATION_SCOPE).css).toBeNull();
  });
});

describe("value FORM allowlist", () => {
  const withSoftForged = (value: string): ResolvedColor => {
    const derivada = deriveBranding("#506d48", RULE);
    return {
      semente: "#506d48",
      papel: "accent",
      derivada: { ...derivada, claro: { ...derivada.claro, accentSoft: value } },
    };
  };

  it.each([
    ["fecha o bloco e injeta regra", "#fff; } body { display: none"],
    ["fecha a tag <style>", "#fff</style><script>x()</script>"],
    ["expressão CSS com url", "url(https://exemplo.invalid/x.png)"],
    ["cor nomeada", "rebeccapurple"],
    ["var com fallback executável", "var(--x, url(javascript:alert(1)))"],
    ["hex com sobra pendurada", "#ff0000 !important"],
    ["comentário que abre e não fecha", "#fff /*"],
  ])("refuses %s, returning null with reason", (label, value) => {
    const { css, motivos: reasons } = brandingCss(withSoftForged(value));


    expect(css).toBeNull();
    expect(reasons.map((m) => m.codigo)).toContain("valor_fora_da_allowlist");
    expect(reasons.find((m) => m.codigo === "valor_fora_da_allowlist")?.alvo).toBe(
      "--color-accent-soft",
    );
  });

  it("accepts the three forms that the product actually emits", () => {
    for (const good of ["#abc", "#a1b2c3", "rgb(1, 2, 3)", "rgba(130, 160, 119, 0.16)"]) {
      expect(brandingCss(withSoftForged(good)).css, good).not.toBeNull();
    }
  });

  it("the entire adversarial fixture serializes, and nothing in the output is suspicious", () => {


    for (const hex of SEMENTES) {
      const { css, motivos: reasons } = brandingCss(colorOf(hex));
      expect(css, hex).not.toBeNull();
      expect(reasons.map((m) => m.codigo), hex).not.toContain("valor_fora_da_allowlist");
      expect(css ?? "", hex).not.toContain("<");
      expect(css ?? "", hex).not.toContain(";}");
    }
  });
});

describe("what the derivation moves and the CSS still doesn't emit", () => {
  it("all displaced semantics become a reason for non-serialization", () => {
    const color = colorOf("#22c55e");
    const movidas = (color.derivada?.motivos ?? []).filter(
      (m) => m.codigo === "semantica_deslocada",
    );
    expect(movidas.length).toBeGreaterThan(0);
    const notEmitidas = brandingCss(color).motivos.filter(
      (m) => m.codigo === "token_nao_serializado",
    );
    expect(notEmitidas).toHaveLength(movidas.length);
  });
});

describe("guardas de mecanismo", () => {
  it("nobody writes the color with style.setProperty", () => {
    const alvos = ["lib/branding/css.ts", "lib/branding/resolve.ts", "app/layout.tsx"];
    for (const target of alvos) {
      const source = fs.readFileSync(path.join(ROOT, target), "utf8");
      const rows = source
        .split("\n")
        .filter((l) => /style\.setProperty/.test(l) && !l.trimStart().startsWith("*"));
      expect(rows, `${target}: ${rows.join(" | ")}`).toEqual([]);
    }
  });

  it("no call site passes selector as loose string", () => {
    const calls: string[] = [];
    const forasteiros: string[] = [];
    for (const target of filesOfSource()) {
      const source = fs.readFileSync(path.join(ROOT, target), "utf8");
      for (const call of source.match(/(?<!function )brandingCss\([^)]*\)/g) ?? []) {
        calls.push(`${target}: ${call}`);
        const scope = call.split(",")[1]?.trim().replace(/\)$/, "");
        if (scope === undefined) continue;
        if (scope === "INSTALLATION_SCOPE" || scope === "ORGANIZATION_SCOPE") continue;
        forasteiros.push(`${target}: ${call}`);
      }
    }
    expect(calls.length, calls.join("\n")).toBeGreaterThanOrEqual(4);
    expect(forasteiros).toEqual([]);
  });

  it("layout injects the block into the <head>, before the theme script", () => {
    const layout = fs.readFileSync(path.join(ROOT, "app/layout.tsx"), "utf8");
    const head = layout.indexOf("<head>");
    const style = layout.indexOf("<EstiloDaMarca />");
    const theme = layout.indexOf("THEME_INIT_SCRIPT }}");
    expect(head).toBeGreaterThan(-1);
    expect(style).toBeGreaterThan(head);
    expect(style).toBeLessThan(layout.indexOf("</head>"));
    expect(style).toBeLessThan(theme);
  });

  it("/app layout wraps the entire tree in the scope marker", () => {
    const layout = fs.readFileSync(path.join(ROOT, "app/app/layout.tsx"), "utf8");
    expect(layout).toMatch(/<div data-marca-org="" className="contents">/);
    const marcador = layout.indexOf("data-marca-org");
    expect(marcador).toBeGreaterThan(-1);
    expect(marcador).toBeLessThan(layout.indexOf("<ImpersonateBanner"));
    expect(marcador).toBeLessThan(layout.indexOf("MfaEnrollGate enrolled"));
  });

  it("the organization block is issued WITHIN the subtree, not at the root", () => {
    const layout = fs.readFileSync(path.join(ROOT, "app/app/layout.tsx"), "utf8");
    const marcador = layout.indexOf('<div data-marca-org=""');
    const style = layout.indexOf("<EstiloDaMarcaDaOrganizacao");


    expect(marcador).toBeGreaterThan(-1);
    expect(style).toBeGreaterThan(marcador);
    const root = fs.readFileSync(path.join(ROOT, "app/layout.tsx"), "utf8");
    expect(root).not.toContain("ORGANIZATION_SCOPE");
  });

  it("the organization block has its own id and is not raised by React", () => {
    const source = fs.readFileSync(
      path.join(ROOT, "app/app/_components/EstiloDaMarcaDaOrganizacao.tsx"),
      "utf8",
    );
    expect(source).toContain('<style id="marca-organizacao"');
    const withoutComment = source
      .split("\n")
      .filter((l) => !l.trimStart().startsWith("*"))
      .join("\n");
    expect(withoutComment).not.toMatch(/\bhref=/);
    expect(withoutComment).not.toMatch(/\bprecedence\b/);
  });
});
