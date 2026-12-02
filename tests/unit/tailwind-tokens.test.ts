import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { CHAVES_DE_TOKEN_DO_TEMA } from "@/lib/extensions/tema";

const ROOT = process.cwd();
const CSS = fs.readFileSync(path.join(ROOT, "app/globals.css"), "utf8");


function block(selector: string): string {
  const rx = new RegExp(`^${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{`, "m");
  const i = CSS.search(rx);
  if (i < 0) throw new Error(`não achei o bloco \`${selector}\` em globals.css`);
  const end = CSS.indexOf("\n}", i);
  if (end < 0) throw new Error(`bloco \`${selector}\` sem fechamento em globals.css`);
  return CSS.slice(i, end);
}


function propsOf(text: string): string[] {
  return [...text.matchAll(/^\s*(--[a-z0-9-]+)\s*:/gim)].flatMap((m) => (m[1] ? [m[1]] : []));
}

describe("Tailwind 4 — the token → utility bridge", () => {
  it("no config in JS nor `@tailwind` directive existed again", () => {
    expect(fs.existsSync(path.join(ROOT, "tailwind.config.ts"))).toBe(false);
    expect(fs.existsSync(path.join(ROOT, "tailwind.config.js"))).toBe(false);
    expect(CSS).not.toMatch(/^@tailwind\s/m);
    expect(CSS).toMatch(/^@import "tailwindcss"/m);
  });

  it("keeps token blocks OUT of `@layer` — this is what neutralizes self-referencing", () => {
    for (const l of CSS.matchAll(/^@layer\s+([a-z]+)\s*\{/gim)) {
      const start = l.index ?? 0;
      const end = CSS.indexOf("\n}", start);
      const body = CSS.slice(start, end < 0 ? CSS.length : end);
      const rules = body.matchAll(/^\s*(:root|\[data-theme="(?:light|dark)"\])\s*\{/gm);
      for (const r of rules) {
        const ofValue = r.index ?? 0;
        const until = body.indexOf("}", ofValue);
        const inside = body.slice(ofValue, until < 0 ? body.length : until);
        expect(
          /^\s*--[a-z0-9-]+\s*:/im.test(inside),
          `\`${r[1]}\` declara token dentro de @layer ${l[1]} — isso liga a auto-referência`,
        ).toBe(false);
      }
    }
  });

  it("every token that `@theme inline` consumes exists on `:root`", () => {
    const root = new Set(propsOf(block(":root")));
    const theme = block("@theme inline");
    const consumidos = [...theme.matchAll(/var\((--[a-z0-9-]+)\)/gi)].flatMap((m) =>
      m[1] ? [m[1]] : [],
    );

    expect(consumidos.length).toBeGreaterThan(50);

    const OF_OUT_DO_CSS = ["--font-atkinson", "--font-mono"];
    const layout = fs.readFileSync(path.join(ROOT, "app/layout.tsx"), "utf8");
    for (const v of OF_OUT_DO_CSS) {
      expect(layout, `${v} deixou de ser declarada pelo next/font`).toContain(`"${v}"`);
    }

    const orfaos = [...new Set(consumidos)].filter(
      (v) => !root.has(v) && !OF_OUT_DO_CSS.includes(v),
    );
    expect(orfaos, `tokens referenciados no @theme mas ausentes do :root`).toEqual([]);
  });

  it("no component uses, as a utility, a token from `:root` that `@theme` does not bridge", () => {
    const doTheme = new Set(propsOf(block("@theme inline")));
    const withoutBridge = [...new Set(propsOf(block(":root")))]
      .filter((p) => p.startsWith("--color-") && !doTheme.has(p))
      .map((p) => p.replace("--color-", ""));

    const culpados = withoutBridge.flatMap((name) =>
      incidents(
        listSources(["app", "components", "lib", "hooks"]),
        new RegExp(
          `(?<=[\\s"'\`:])(?:text|bg|border|ring|outline|fill|stroke|from|via|to|divide|accent|caret|shadow)-${name}(?=[\\s"'\`/!]|$)`,
          "g",
        ),
      ).map((where) => `${where}  (${name})`),
    );

    expect(
      culpados,
      "classe montada com nome de token que o `@theme inline` não faz ponte — ela não gera CSS nenhum",
    ).toEqual([]);
  });

  it("`@source` covers every folder that actually writes className", () => {
    const declared = [...CSS.matchAll(/^@source\s+"\.\.\/([a-z-]+)"/gim)].flatMap((m) =>
      m[1] ? [m[1]] : [],
    );
    expect(declared.length).toBeGreaterThan(0);

    const raizesWithClass = fs
      .readdirSync(ROOT, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith(".") && d.name !== "node_modules")
      .map((d) => d.name)
      .filter((name) => {
        if (["tests", "docs", "scripts", "supabase", "public", "tasks", "loop"].includes(name)) {
          return false;
        }
        return hasClassName(path.join(ROOT, name));
      });

    const missing = raizesWithClass.filter((n) => !declared.includes(n));
    expect(missing, "pasta com className fora do @source de app/globals.css").toEqual([]);
  });
});

describe("Tailwind 4 — utilities that have changed their meaning", () => {
  const FILES = listSources(["app", "components", "lib", "hooks"]);

  it("does not use pure `rounded` — in v4 it is 0.25rem, not the product's `--radius-md`", () => {
    const culpados = incidents(FILES, /(?<=[\s"'`:])rounded(?=[\s"'`!]|$)/g);
    expect(culpados, "use `rounded-md` (8px) ou o grau explícito").toEqual([]);
  });

  it("does not use `outline-none` — in v4 this name became `outline-hidden`", () => {
    const culpados = incidents(FILES, /(?<=[\s"'`:])outline-none(?=[\s"'`!]|$)/g);
    expect(culpados, "use `outline-hidden`").toEqual([]);
  });

  it("does not use pure `shadow` — v4 embeds a fixed black, blind to the dark theme", () => {
    const culpados = incidents(FILES, /(?<=[\s"'`:])shadow(?=[\s"'`!]|$)/g);
    expect(culpados, "use `shadow-sm` (o `--shadow-sm` do produto) ou o grau explícito").toEqual([]);
  });

  it("does not use `flex-shrink-*` / `flex-grow-*` — renamed to `shrink-*` / `grow-*`", () => {
    const culpados = incidents(FILES, /(?<=[\s"'`:])flex-(shrink|grow)(-\d+)?(?=[\s"'`!]|$)/g);
    expect(culpados, "use `shrink-*` / `grow-*`").toEqual([]);
  });
});

describe("Tailwind 4 — `space-*` puts margin on PREVIOUS child", () => {
  it("the label declares block display — otherwise the group margin evaporates", () => {
    const source = fs.readFileSync(path.join(ROOT, "components/ui/label.tsx"), "utf8");
    const classes = /cva\(\s*\n?\s*"([^"]+)"/.exec(source)?.[1] ?? "";
    expect(classes, "não achei a string de classe do labelVariants").not.toBe("");
    expect(
      /\b(block|inline-block|flex|inline-flex|grid|inline-grid|table)\b/.test(classes),
      `labelVariants voltou a ser inline: "${classes}"`,
    ).toBe(true);
  });

  it("no raw `<label>` inside spaced container is left without display", () => {
    const DISPLAY = /\b(block|inline-block|flex|inline-flex|grid|inline-grid|table)\b/;
    const suspeitos: string[] = [];
    for (const f of listSources(["app", "components"])) {
      if (!f.endsWith(".tsx")) continue;
      const rows = fs.readFileSync(f, "utf8").split("\n");
      rows.forEach((row, i) => {
        const m = /<label[^>]*className="([^"]*)"/.exec(row);
        if (!m || DISPLAY.test(m[1] ?? "")) return;
        const context = rows.slice(Math.max(0, i - 3), i).join("\n");
        if (/space-[xy]-[0-9.]+/.test(context)) {
          suspeitos.push(`${path.relative(ROOT, f)}:${i + 1}`);
        }
      });
    }
    expect(suspeitos, "adicione `block` — senão a margem do grupo evapora").toEqual([]);
  });

  it("No label component of the design system is left without a display", () => {
    const dir = path.join(ROOT, "components/ui");
    const suspeitos: string[] = [];
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".tsx"))) {
      const src = fs.readFileSync(path.join(dir, f), "utf8");
      for (const m of src.matchAll(/<label\s+className="([^"]*)"/g)) {
        const c = m[1] ?? "";
        if (!/\b(block|inline-block|flex|inline-flex|grid|table)\b/.test(c)) {
          suspeitos.push(`components/ui/${f}: <label className="${c.slice(0, 50)}">`);
        }
      }
    }
    expect(suspeitos, "rótulo inline dentro de componente de UI").toEqual([]);
  });
});



function listSources(raizes: string[]): string[] {
  const output: string[] = [];
  const runs = (dir: string) => {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, d.name);
      if (d.isDirectory()) {
        if (d.name === "node_modules" || d.name.startsWith(".")) continue;
        runs(p);
      } else if (/\.tsx?$/.test(d.name) && !/\.(test|spec)\.tsx?$/.test(d.name)) {
        output.push(p);
      }
    }
  };
  for (const r of raizes) {
    const p = path.join(ROOT, r);
    if (fs.existsSync(p)) runs(p);
  }
  return output;
}

function incidents(files: string[], rx: RegExp): string[] {
  const achados: string[] = [];
  for (const f of files) {
    const rows = fs.readFileSync(f, "utf8").split("\n");
    rows.forEach((row, i) => {
      const raw = row.trimStart();
      if (raw.startsWith("*") || raw.startsWith("//") || raw.startsWith("/*")) return;
      if (new RegExp(rx.source, rx.flags.replace("g", "")).test(row)) {
        achados.push(`${path.relative(ROOT, f)}:${i + 1}`);
      }
    });
  }
  return achados;
}

function hasClassName(dir: string): boolean {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    if (d.name === "node_modules" || d.name.startsWith(".")) continue;
    const p = path.join(dir, d.name);
    if (d.isDirectory()) {
      if (hasClassName(p)) return true;
    } else if (/\.tsx$/.test(d.name) && fs.readFileSync(p, "utf8").includes("className=")) {
      return true;
    }
  }
  return false;
}

describe("Tailwind 4 — alpha in text color now PAINTS, so needs to change contrast", () => {
  const MINIMUM_AA = 4.5;

  const FUNDOS_OF_PAGE = ["surface", "bg", "surface-elevated"];


  function channels(v: string): [number, number, number] | null {
    const s = v.trim();
    const m6 = /^#([0-9a-f]{6})$/i.exec(s);
    if (m6?.[1]) {
      const h = m6[1];
      return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
    }
    const m3 = /^#([0-9a-f]{3})$/i.exec(s);
    if (m3?.[1]) {
      const h = m3[1];
      return [0, 1, 2].map((i) => parseInt(h[i]! + h[i]!, 16)) as [number, number, number];
    }
    return null;
  }


  function mapOf(text: string): Map<string, string> {
    const m = new Map<string, string>();
    for (const d of text.matchAll(/^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/gim)) {
      if (d[1] && d[2] && !m.has(d[1])) m.set(d[1], d[2].trim());
    }
    return m;
  }

  const THEME = {
    claro: mapOf(block(":root")),
    escuro: mapOf(block('[data-theme="dark"]')),
  };
  const BRIDGE = mapOf(block("@theme inline"));

  function colorToken(name: string, theme: "claro" | "escuro"): [number, number, number] | null {
    let current = `--color-${name}`;
    for (let i = 0; i < 8; i++) {
      const bruto = THEME[theme].get(current) ?? BRIDGE.get(current);
      if (!bruto) return null;
      const direct = channels(bruto);
      if (direct) return direct;
      const via = /^var\(\s*(--[a-z0-9-]+)\s*\)$/i.exec(bruto);
      if (!via?.[1]) return null;
      if (via[1] === current) {


        const prim = THEME[theme].get(current);
        return prim ? channels(prim) : null;
      }
      current = via[1];
    }
    return null;
  }

  function luminancia([r, g, b]: [number, number, number]): number {
    const c = [r, g, b].map((v) => {
      const x = v / 255;
      return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }

  function contrast(fg: [number, number, number], bg: [number, number, number]): number {
    const [a, b] = [luminancia(fg), luminancia(bg)].sort((x, y) => y - x) as [number, number];
    return (a + 0.05) / (b + 0.05);
  }

  function about(
    fg: [number, number, number],
    bg: [number, number, number],
    alpha: number,
  ): [number, number, number] {
    return fg.map((f, i) => Math.round(f * alpha + bg[i]! * (1 - alpha))) as [
      number,
      number,
      number,
    ];
  }


  function fundosOf(token: string): string[] {
    const pair = /^(.+)-foreground$/.exec(token)?.[1];
    if (!pair) return FUNDOS_OF_PAGE;
    const colorPair = colorToken(pair, "claro");
    const isBackgroundOfPage = FUNDOS_OF_PAGE.some((f) => {
      const c = colorToken(f, "claro");
      return c && colorPair && c.join() === colorPair.join();
    });
    return isBackgroundOfPage || !colorPair ? FUNDOS_OF_PAGE : [pair];
  }

  it("no `text-<token>/<alpha>` falls below 4.5:1 in either theme", () => {
    const FILES = listSources(["app", "components", "lib", "hooks"]);
    const rx = /(?<=[\s"'`:])text-([a-z][a-z0-9-]*)\/(\d{1,3})(?=[\s"'`!]|$)/g;

    const reprovados: string[] = [];
    const notMedidos: string[] = [];
    let medidos = 0;

    for (const f of FILES) {
      const rows = fs.readFileSync(f, "utf8").split("\n");
      rows.forEach((row, i) => {
        const raw = row.trimStart();
        if (raw.startsWith("*") || raw.startsWith("//") || raw.startsWith("/*")) return;
        if (row.includes("aria-hidden")) return;
        for (const m of row.matchAll(rx)) {
          const token = m[1]!;
          const alpha = Number(m[2]) / 100;
          const where = `${path.relative(ROOT, f)}:${i + 1}  text-${token}/${m[2]}`;
          for (const theme of ["claro", "escuro"] as const) {
            const color = colorToken(token, theme);
            if (!color) {


              notMedidos.push(`${where} [${theme}]`);
              continue;
            }
            for (const nameBackground of fundosOf(token)) {
              const bg = colorToken(nameBackground, theme);
              if (!bg) {
                notMedidos.push(`${where} [${theme}] fundo ${nameBackground}`);
                continue;
              }
              medidos++;
              const r = contrast(about(color, bg, alpha), bg);
              if (r < MINIMUM_AA) {
                reprovados.push(
                  `${where} → ${r.toFixed(2)}:1 sobre --color-${nameBackground} (${theme}); ` +
                    `sem o /${m[2]} seria ${contrast(color, bg).toFixed(2)}:1`,
                );
              }
            }
          }
        }
      });
    }

    expect(medidos, `guarda cega: nenhum alpha medido. Não-medidos: ${notMedidos.join(", ")}`)
      .toBeGreaterThan(0);

    expect(
      [...new Set(reprovados)].sort(),
      "o alpha PINTA no v4: ou tire o `/NN` (restaura o que a produção já mostra) ou use um alpha que passe",
    ).toEqual([]);
  });
});

describe("Tailwind 4 — `bg-surface-*` without token is a dumb class", () => {
  const BRIDGE = new Set(propsOf(block("@theme inline")));
  const DECLARED = new Set(propsOf(block(":root")));
  const SOURCES_OF_UI = listSources(["app", "components", "lib", "hooks"]);

  function surfaces(files: string[]): { onde: string; nome: string }[] {
    const achados: { onde: string; nome: string }[] = [];
    const rx = /(?<=[\s"'`:])bg-(surface-[a-z0-9-]+)(?=[\s"'`/!]|$)/g;
    for (const f of files) {
      const rows = fs.readFileSync(f, "utf8").split("\n");
      rows.forEach((row, i) => {
        const raw = row.trimStart();
        if (raw.startsWith("*") || raw.startsWith("//") || raw.startsWith("/*")) return;
        for (const m of row.matchAll(rx)) {
          achados.push({ onde: `${path.relative(ROOT, f)}:${i + 1}`, nome: m[1]! });
        }
      });
    }
    return achados;
  }

  const resolve = (name: string) =>
    DECLARED.has(`--color-${name}`) && BRIDGE.has(`--color-${name}`);

  it("no class `bg-surface-*` names token that CSS does not declare and `@theme` does not bridge", () => {
    const achadas = surfaces(SOURCES_OF_UI);

    expect(achadas.length).toBeGreaterThan(50);

    const mudas = achadas
      .filter(({ nome: name }) => !resolve(name))
      .map(({ onde: where, nome: name }) => `${where}  bg-${name}`);
    expect(
      mudas,
      "`bg-surface-*` sem `--color-surface-*` no `:root` + ponte no `@theme inline` não gera regra nenhuma: o elemento fica transparente, com build verde",
    ).toEqual([]);
  });

  it("the six surfaces of the funnel frame resolve (issue #3791)", () => {


    const WEBSITES = [
      "app/app/pipelines/[id]/_client.tsx",
      "components/kanban/NextActionSlot.tsx",
      "components/kanban/ReactivationSlot.tsx",
      "components/kanban/KanbanBoard.tsx",
      "components/kanban/StageColumn.tsx",
    ];
    const achadas = surfaces(WEBSITES.map((p) => path.join(ROOT, p)));



    expect(
      achadas.length,
      `esperava ao menos 6 usos de bg-surface-* no quadro do funil, achei ${achadas.length}`,
    ).toBeGreaterThanOrEqual(6);

    expect(
      achadas.filter(({ nome: name }) => !resolve(name)).map(({ onde: where, nome: name }) => `${where}  bg-${name}`),
      "superfície do quadro sem fundo: nenhuma destas classes pinta hoje",
    ).toEqual([]);
  });

  it("`surface-elevated` resolves to color in both themes and is distinguished from the page and card", () => {

    const declarations = (selector: string) => {
      const map = new Map<string, string>();
      for (const d of block(selector).matchAll(/^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/gim)) {
        if (d[1] && d[2]) map.set(d[1], d[2].trim());
      }
      return map;
    };

    const BLOCKS = {
      ":root": declarations(":root"),
      '[data-theme="dark"]': declarations('[data-theme="dark"]'),
      '[data-theme="light"]': declarations('[data-theme="light"]'),
    } as const;

    for (const [name, map] of Object.entries(BLOCKS)) {
      const elevada = map.get("--color-surface-elevated");
      expect(elevada, `--color-surface-elevated ausente em ${name}`).toMatch(/^#[0-9a-f]{6}$/i);

      for (const neighbor of ["--color-surface", "--color-bg"]) {
        expect(map.get(neighbor), `${neighbor} ausente em ${name}`).toMatch(/^#[0-9a-f]{6}$/i);
        expect(
          elevada,
          `em ${name} a superfície elevada repete ${neighbor}: a coluna e o hover continuariam invisíveis`,
        ).not.toBe(map.get(neighbor));
      }
    }


    expect(BRIDGE.has("--color-surface-elevated")).toBe(true);

    expect(CHAVES_DE_TOKEN_DO_TEMA as readonly string[]).toContain("--color-surface-elevated");
  });
});
