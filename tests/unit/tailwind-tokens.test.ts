import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { CHAVES_DE_TOKEN_DO_TEMA } from "@/lib/extensions/tema";

const RAIZ = process.cwd();
const CSS = fs.readFileSync(path.join(RAIZ, "app/globals.css"), "utf8");

/** Recorta `<seletor> { … }` por casamento de chave, ancorado em início de linha. */
function bloco(seletor: string): string {
  const rx = new RegExp(`^${seletor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{`, "m");
  const i = CSS.search(rx);
  if (i < 0) throw new Error(`não achei o bloco \`${seletor}\` em globals.css`);
  const fim = CSS.indexOf("\n}", i);
  if (fim < 0) throw new Error(`bloco \`${seletor}\` sem fechamento em globals.css`);
  return CSS.slice(i, fim);
}

/** Nomes de custom property declarados dentro de um bloco. */
function propsDe(texto: string): string[] {
  return [...texto.matchAll(/^\s*(--[a-z0-9-]+)\s*:/gim)].flatMap((m) => (m[1] ? [m[1]] : []));
}

describe("Tailwind 4 — a ponte token → utilitário", () => {
  it("não voltou a existir config em JS nem diretiva `@tailwind`", () => {
    expect(fs.existsSync(path.join(RAIZ, "tailwind.config.ts"))).toBe(false);
    expect(fs.existsSync(path.join(RAIZ, "tailwind.config.js"))).toBe(false);
    expect(CSS).not.toMatch(/^@tailwind\s/m);
    expect(CSS).toMatch(/^@import "tailwindcss"/m);
  });

  it("mantém os blocos de token FORA de `@layer` — é o que neutraliza a auto-referência", () => {
    for (const l of CSS.matchAll(/^@layer\s+([a-z]+)\s*\{/gim)) {
      const inicio = l.index ?? 0;
      const fim = CSS.indexOf("\n}", inicio);
      const corpo = CSS.slice(inicio, fim < 0 ? CSS.length : fim);
      const regras = corpo.matchAll(/^\s*(:root|\[data-theme="(?:light|dark)"\])\s*\{/gm);
      for (const r of regras) {
        const de = r.index ?? 0;
        const ate = corpo.indexOf("}", de);
        const dentro = corpo.slice(de, ate < 0 ? corpo.length : ate);
        expect(
          /^\s*--[a-z0-9-]+\s*:/im.test(dentro),
          `\`${r[1]}\` declara token dentro de @layer ${l[1]} — isso liga a auto-referência`,
        ).toBe(false);
      }
    }
  });

  it("todo token que o `@theme inline` consome existe no `:root`", () => {
    const raiz = new Set(propsDe(bloco(":root")));
    const tema = bloco("@theme inline");
    const consumidos = [...tema.matchAll(/var\((--[a-z0-9-]+)\)/gi)].flatMap((m) =>
      m[1] ? [m[1]] : [],
    );

    expect(consumidos.length).toBeGreaterThan(50);

    const DE_FORA_DO_CSS = ["--font-atkinson", "--font-mono"];
    const layout = fs.readFileSync(path.join(RAIZ, "app/layout.tsx"), "utf8");
    for (const v of DE_FORA_DO_CSS) {
      expect(layout, `${v} deixou de ser declarada pelo next/font`).toContain(`"${v}"`);
    }

    const orfaos = [...new Set(consumidos)].filter(
      (v) => !raiz.has(v) && !DE_FORA_DO_CSS.includes(v),
    );
    expect(orfaos, `tokens referenciados no @theme mas ausentes do :root`).toEqual([]);
  });

  it("nenhum componente usa, como utilitário, token do `:root` que o `@theme` não faz ponte", () => {
    const doTema = new Set(propsDe(bloco("@theme inline")));
    const semPonte = [...new Set(propsDe(bloco(":root")))]
      .filter((p) => p.startsWith("--color-") && !doTema.has(p))
      .map((p) => p.replace("--color-", ""));

    const culpados = semPonte.flatMap((nome) =>
      ocorrencias(
        listarFontes(["app", "components", "lib", "hooks"]),
        new RegExp(
          `(?<=[\\s"'\`:])(?:text|bg|border|ring|outline|fill|stroke|from|via|to|divide|accent|caret|shadow)-${nome}(?=[\\s"'\`/!]|$)`,
          "g",
        ),
      ).map((onde) => `${onde}  (${nome})`),
    );

    expect(
      culpados,
      "classe montada com nome de token que o `@theme inline` não faz ponte — ela não gera CSS nenhum",
    ).toEqual([]);
  });

  it("o `@source` cobre toda pasta que realmente escreve className", () => {
    const declarados = [...CSS.matchAll(/^@source\s+"\.\.\/([a-z-]+)"/gim)].flatMap((m) =>
      m[1] ? [m[1]] : [],
    );
    expect(declarados.length).toBeGreaterThan(0);

    const raizesComClasse = fs
      .readdirSync(RAIZ, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith(".") && d.name !== "node_modules")
      .map((d) => d.name)
      .filter((nome) => {
        if (["tests", "docs", "scripts", "supabase", "public", "tasks", "loop"].includes(nome)) {
          return false;
        }
        return temClassName(path.join(RAIZ, nome));
      });

    const faltando = raizesComClasse.filter((n) => !declarados.includes(n));
    expect(faltando, "pasta com className fora do @source de app/globals.css").toEqual([]);
  });
});

describe("Tailwind 4 — utilitários que mudaram de significado", () => {
  const ARQUIVOS = listarFontes(["app", "components", "lib", "hooks"]);

  it("não usa `rounded` puro — no v4 ele é 0.25rem, não o `--radius-md` do produto", () => {
    const culpados = ocorrencias(ARQUIVOS, /(?<=[\s"'`:])rounded(?=[\s"'`!]|$)/g);
    expect(culpados, "use `rounded-md` (8px) ou o grau explícito").toEqual([]);
  });

  it("não usa `outline-none` — no v4 esse nome virou `outline-hidden`", () => {
    const culpados = ocorrencias(ARQUIVOS, /(?<=[\s"'`:])outline-none(?=[\s"'`!]|$)/g);
    expect(culpados, "use `outline-hidden`").toEqual([]);
  });

  it("não usa `shadow` puro — o v4 embute um preto fixo, cego ao tema escuro", () => {
    const culpados = ocorrencias(ARQUIVOS, /(?<=[\s"'`:])shadow(?=[\s"'`!]|$)/g);
    expect(culpados, "use `shadow-sm` (o `--shadow-sm` do produto) ou o grau explícito").toEqual([]);
  });

  it("não usa `flex-shrink-*` / `flex-grow-*` — renomeados para `shrink-*` / `grow-*`", () => {
    const culpados = ocorrencias(ARQUIVOS, /(?<=[\s"'`:])flex-(shrink|grow)(-\d+)?(?=[\s"'`!]|$)/g);
    expect(culpados, "use `shrink-*` / `grow-*`").toEqual([]);
  });
});

describe("Tailwind 4 — `space-*` põe a margem no filho ANTERIOR", () => {
  it("o rótulo declara display de bloco — senão a margem do grupo evapora", () => {
    const fonte = fs.readFileSync(path.join(RAIZ, "components/ui/label.tsx"), "utf8");
    const classes = /cva\(\s*\n?\s*"([^"]+)"/.exec(fonte)?.[1] ?? "";
    expect(classes, "não achei a string de classe do labelVariants").not.toBe("");
    expect(
      /\b(block|inline-block|flex|inline-flex|grid|inline-grid|table)\b/.test(classes),
      `labelVariants voltou a ser inline: "${classes}"`,
    ).toBe(true);
  });

  it("nenhum `<label>` cru dentro de container espaçado fica sem display", () => {
    const DISPLAY = /\b(block|inline-block|flex|inline-flex|grid|inline-grid|table)\b/;
    const suspeitos: string[] = [];
    for (const f of listarFontes(["app", "components"])) {
      if (!f.endsWith(".tsx")) continue;
      const linhas = fs.readFileSync(f, "utf8").split("\n");
      linhas.forEach((linha, i) => {
        const m = /<label[^>]*className="([^"]*)"/.exec(linha);
        if (!m || DISPLAY.test(m[1] ?? "")) return;
        const contexto = linhas.slice(Math.max(0, i - 3), i).join("\n");
        if (/space-[xy]-[0-9.]+/.test(contexto)) {
          suspeitos.push(`${path.relative(RAIZ, f)}:${i + 1}`);
        }
      });
    }
    expect(suspeitos, "adicione `block` — senão a margem do grupo evapora").toEqual([]);
  });

  it("nenhum componente de rótulo do design system fica sem display", () => {
    const dir = path.join(RAIZ, "components/ui");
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

// ── auxiliares ────────────────────────────────────────────────────────────

function listarFontes(raizes: string[]): string[] {
  const saida: string[] = [];
  const anda = (dir: string) => {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, d.name);
      if (d.isDirectory()) {
        if (d.name === "node_modules" || d.name.startsWith(".")) continue;
        anda(p);
      } else if (/\.tsx?$/.test(d.name) && !/\.(test|spec)\.tsx?$/.test(d.name)) {
        saida.push(p);
      }
    }
  };
  for (const r of raizes) {
    const p = path.join(RAIZ, r);
    if (fs.existsSync(p)) anda(p);
  }
  return saida;
}

function ocorrencias(arquivos: string[], rx: RegExp): string[] {
  const achados: string[] = [];
  for (const f of arquivos) {
    const linhas = fs.readFileSync(f, "utf8").split("\n");
    linhas.forEach((linha, i) => {
      const cru = linha.trimStart();
      if (cru.startsWith("*") || cru.startsWith("//") || cru.startsWith("/*")) return;
      if (new RegExp(rx.source, rx.flags.replace("g", "")).test(linha)) {
        achados.push(`${path.relative(RAIZ, f)}:${i + 1}`);
      }
    });
  }
  return achados;
}

function temClassName(dir: string): boolean {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    if (d.name === "node_modules" || d.name.startsWith(".")) continue;
    const p = path.join(dir, d.name);
    if (d.isDirectory()) {
      if (temClassName(p)) return true;
    } else if (/\.tsx$/.test(d.name) && fs.readFileSync(p, "utf8").includes("className=")) {
      return true;
    }
  }
  return false;
}

describe("Tailwind 4 — alpha em cor de texto agora PINTA, então precisa passar no contraste", () => {
  const MINIMO_AA = 4.5;
  /** Fundos de página, por nome de token (sem o prefixo `--color-`). */
  const FUNDOS_DE_PAGINA = ["surface", "bg", "surface-elevated"];

  /** `#rgb`/`#rrggbb` → canais. Devolve null para o que não sabemos medir. */
  function canais(v: string): [number, number, number] | null {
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

  /** Declarações `--x: valor` de um bloco, como mapa. */
  function mapaDe(texto: string): Map<string, string> {
    const m = new Map<string, string>();
    for (const d of texto.matchAll(/^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/gim)) {
      if (d[1] && d[2] && !m.has(d[1])) m.set(d[1], d[2].trim());
    }
    return m;
  }

  const TEMA = {
    claro: mapaDe(bloco(":root")),
    escuro: mapaDe(bloco('[data-theme="dark"]')),
  };
  const PONTE = mapaDe(bloco("@theme inline"));

  function corDoToken(nome: string, tema: "claro" | "escuro"): [number, number, number] | null {
    let atual = `--color-${nome}`;
    for (let i = 0; i < 8; i++) {
      const bruto = TEMA[tema].get(atual) ?? PONTE.get(atual);
      if (!bruto) return null;
      const direto = canais(bruto);
      if (direto) return direto;
      const via = /^var\(\s*(--[a-z0-9-]+)\s*\)$/i.exec(bruto);
      if (!via?.[1]) return null;
      if (via[1] === atual) {
        // `--x: var(--x)` é a ponte do `@theme inline` apontando para a
        // primitiva de mesmo nome; a paleta do tema é quem tem o valor.
        const prim = TEMA[tema].get(atual);
        return prim ? canais(prim) : null;
      }
      atual = via[1];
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

  function contraste(fg: [number, number, number], bg: [number, number, number]): number {
    const [a, b] = [luminancia(fg), luminancia(bg)].sort((x, y) => y - x) as [number, number];
    return (a + 0.05) / (b + 0.05);
  }

  function sobre(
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

  /** Os fundos contra os quais ESTE token é medido — ver decisão (1) acima. */
  function fundosDe(token: string): string[] {
    const par = /^(.+)-foreground$/.exec(token)?.[1];
    if (!par) return FUNDOS_DE_PAGINA;
    const corDoPar = corDoToken(par, "claro");
    const ehFundoDePagina = FUNDOS_DE_PAGINA.some((f) => {
      const c = corDoToken(f, "claro");
      return c && corDoPar && c.join() === corDoPar.join();
    });
    return ehFundoDePagina || !corDoPar ? FUNDOS_DE_PAGINA : [par];
  }

  it("nenhum `text-<token>/<alpha>` cai abaixo de 4.5:1 em nenhum dos dois temas", () => {
    const ARQUIVOS = listarFontes(["app", "components", "lib", "hooks"]);
    const rx = /(?<=[\s"'`:])text-([a-z][a-z0-9-]*)\/(\d{1,3})(?=[\s"'`!]|$)/g;

    const reprovados: string[] = [];
    const naoMedidos: string[] = [];
    let medidos = 0;

    for (const f of ARQUIVOS) {
      const linhas = fs.readFileSync(f, "utf8").split("\n");
      linhas.forEach((linha, i) => {
        const cru = linha.trimStart();
        if (cru.startsWith("*") || cru.startsWith("//") || cru.startsWith("/*")) return;
        if (linha.includes("aria-hidden")) return; // ver decisão (2) acima
        for (const m of linha.matchAll(rx)) {
          const token = m[1]!;
          const alpha = Number(m[2]) / 100;
          const onde = `${path.relative(RAIZ, f)}:${i + 1}  text-${token}/${m[2]}`;
          for (const tema of ["claro", "escuro"] as const) {
            const cor = corDoToken(token, tema);
            if (!cor) {
              // Sonda cega que devolve verde é indistinguível de guarda morta:
              // registra em vez de silenciar.
              naoMedidos.push(`${onde} [${tema}]`);
              continue;
            }
            for (const nomeFundo of fundosDe(token)) {
              const bg = corDoToken(nomeFundo, tema);
              if (!bg) {
                naoMedidos.push(`${onde} [${tema}] fundo ${nomeFundo}`);
                continue;
              }
              medidos++;
              const r = contraste(sobre(cor, bg, alpha), bg);
              if (r < MINIMO_AA) {
                reprovados.push(
                  `${onde} → ${r.toFixed(2)}:1 sobre --color-${nomeFundo} (${tema}); ` +
                    `sem o /${m[2]} seria ${contraste(cor, bg).toFixed(2)}:1`,
                );
              }
            }
          }
        }
      });
    }

    expect(medidos, `guarda cega: nenhum alpha medido. Não-medidos: ${naoMedidos.join(", ")}`)
      .toBeGreaterThan(0);

    expect(
      [...new Set(reprovados)].sort(),
      "o alpha PINTA no v4: ou tire o `/NN` (restaura o que a produção já mostra) ou use um alpha que passe",
    ).toEqual([]);
  });
});

describe("Tailwind 4 — `bg-surface-*` sem token é classe muda", () => {
  const PONTE = new Set(propsDe(bloco("@theme inline")));
  const DECLARADOS = new Set(propsDe(bloco(":root")));
  const FONTES_DE_UI = listarFontes(["app", "components", "lib", "hooks"]);

  function superficies(arquivos: string[]): { onde: string; nome: string }[] {
    const achados: { onde: string; nome: string }[] = [];
    const rx = /(?<=[\s"'`:])bg-(surface-[a-z0-9-]+)(?=[\s"'`/!]|$)/g;
    for (const f of arquivos) {
      const linhas = fs.readFileSync(f, "utf8").split("\n");
      linhas.forEach((linha, i) => {
        const cru = linha.trimStart();
        if (cru.startsWith("*") || cru.startsWith("//") || cru.startsWith("/*")) return;
        for (const m of linha.matchAll(rx)) {
          achados.push({ onde: `${path.relative(RAIZ, f)}:${i + 1}`, nome: m[1]! });
        }
      });
    }
    return achados;
  }

  const resolve = (nome: string) =>
    DECLARADOS.has(`--color-${nome}`) && PONTE.has(`--color-${nome}`);

  it("nenhuma classe `bg-surface-*` nomeia token que o CSS não declara e o `@theme` não faz ponte", () => {
    const achadas = superficies(FONTES_DE_UI);

    expect(achadas.length).toBeGreaterThan(50);

    const mudas = achadas
      .filter(({ nome }) => !resolve(nome))
      .map(({ onde, nome }) => `${onde}  bg-${nome}`);
    expect(
      mudas,
      "`bg-surface-*` sem `--color-surface-*` no `:root` + ponte no `@theme inline` não gera regra nenhuma: o elemento fica transparente, com build verde",
    ).toEqual([]);
  });

  it("as seis superfícies do quadro do funil resolvem (issue #3791)", () => {
    // Os seis usos medidos na `main` a9a99abc86, arquivo por arquivo — a lista
    // é o escopo da issue, e falhar aqui é falhar no defeito que o autor viu.
    const SITES = [
      "app/app/pipelines/[id]/_client.tsx", // aviso de funil arquivado
      "components/kanban/NextActionSlot.tsx", // hover de "Ignorar"
      "components/kanban/ReactivationSlot.tsx", // hover de "Encerrar"
      "components/kanban/KanbanBoard.tsx", // esqueleto do quadro
      "components/kanban/StageColumn.tsx", // coluna (2: corpo e cabeçalho)
    ];
    const achadas = superficies(SITES.map((p) => path.join(RAIZ, p)));

    // `StageColumn.tsx` contribui com dois; o piso é 6, e não igualdade, para
    // que uma coluna nova legítima não reprove por ser a sétima.
    expect(
      achadas.length,
      `esperava ao menos 6 usos de bg-surface-* no quadro do funil, achei ${achadas.length}`,
    ).toBeGreaterThanOrEqual(6);

    expect(
      achadas.filter(({ nome }) => !resolve(nome)).map(({ onde, nome }) => `${onde}  bg-${nome}`),
      "superfície do quadro sem fundo: nenhuma destas classes pinta hoje",
    ).toEqual([]);
  });

  it("`surface-elevated` resolve para cor nos dois temas e se distingue da página e do card", () => {
    /** Declarações `--x: valor` de um bloco, como mapa. */
    const declaracoes = (seletor: string) => {
      const mapa = new Map<string, string>();
      for (const d of bloco(seletor).matchAll(/^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/gim)) {
        if (d[1] && d[2]) mapa.set(d[1], d[2].trim());
      }
      return mapa;
    };

    const BLOCOS = {
      ":root": declaracoes(":root"),
      '[data-theme="dark"]': declaracoes('[data-theme="dark"]'),
      '[data-theme="light"]': declaracoes('[data-theme="light"]'),
    } as const;

    for (const [nome, mapa] of Object.entries(BLOCOS)) {
      const elevada = mapa.get("--color-surface-elevated");
      expect(elevada, `--color-surface-elevated ausente em ${nome}`).toMatch(/^#[0-9a-f]{6}$/i);

      for (const vizinho of ["--color-surface", "--color-bg"]) {
        expect(mapa.get(vizinho), `${vizinho} ausente em ${nome}`).toMatch(/^#[0-9a-f]{6}$/i);
        expect(
          elevada,
          `em ${nome} a superfície elevada repete ${vizinho}: a coluna e o hover continuariam invisíveis`,
        ).not.toBe(mapa.get(vizinho));
      }
    }

    // E a ponte: sem ela a classe existe no código e não no CSS.
    expect(PONTE.has("--color-surface-elevated")).toBe(true);

    expect(CHAVES_DE_TOKEN_DO_TEMA as readonly string[]).toContain("--color-surface-elevated");
  });
});
