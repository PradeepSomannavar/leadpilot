import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const PAINEL = "components/inbox/CRMSidePanel.tsx";
const LAYOUT = "components/inbox/InboxLayout.tsx";
const PASTA_INBOX = "components/inbox";

/** Toda quebra forçada aceita pelo projeto. `wrap-anywhere` é a preferida. */
const QUEBRA_FORCADA = /(?:\bwrap-anywhere\b|\bbreak-words\b|\bbreak-all\b)/;

function ler(caminho: string): string {
  return readFileSync(join(process.cwd(), caminho), "utf8");
}

function tsxDe(dir: string): string[] {
  const saida: string[] = [];
  for (const nome of readdirSync(dir)) {
    if (nome === "node_modules" || nome === ".next") continue;
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) saida.push(...tsxDe(caminho));
    else if (/\.tsx$/.test(nome)) saida.push(caminho);
  }
  return saida;
}

/** Cada className de abertura de tag, para não casar classe em comentário. */
function classNames(): Array<{ arquivo: string; linha: number; classe: string }> {
  const saida: Array<{ arquivo: string; linha: number; classe: string }> = [];
  for (const arquivo of tsxDe(PASTA_INBOX)) {
    const texto = readFileSync(arquivo, "utf8");
    const re = /className=\{?\s*(["'`])((?:\\.|(?!\1)[\s\S])*)\1/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(texto)) !== null) {
      saida.push({
        arquivo: arquivo.replace(`${process.cwd()}/`, ""),
        linha: texto.slice(0, m.index).split("\n").length,
        classe: m[2]!,
      });
    }
  }
  return saida;
}

describe("inbox — texto longo não empurra a coluna (#1802)", () => {
  it("régua 1: todo whitespace-pre-wrap do inbox tem quebra forçada ao lado", () => {
    const semQuebra = classNames()
      .filter((c) => c.classe.includes("whitespace-pre-wrap"))
      .filter((c) => !QUEBRA_FORCADA.test(c.classe));

    // O defeito do #1802 era exatamente este: `whitespace-pre-wrap` sozinho
    // no fato da "Memória do contato" — URL não tinha onde quebrar a linha.
    expect(
      semQuebra,
      `classe(s) com whitespace-pre-wrap SEM quebra forçada:\n${semQuebra
        .map((c) => `  ${c.arquivo}:${c.linha}  ${c.classe}`)
        .join("\n")}`,
    ).toEqual([]);
  });

  it("régua 2: o fato da Memória do contato quebra em qualquer ponto, e não volta break-words", () => {
    const fonte = ler(PAINEL);
    const linha = fonte.split("\n").find((l) => l.includes("f.headline"));
    expect(linha, `não achei o bloco de fatos em ${PAINEL}`).toBeDefined();

    const summary = linha!.match(/<summary[^>]*>/)?.[0] ?? "";
    expect(summary, `o <summary> do fato precisa de wrap-anywhere: ${summary}`).toContain(
      "wrap-anywhere",
    );

    const paragrafo = linha!.match(/<p[^>]*>/)?.[0] ?? "";
    expect(paragrafo, `o <p> do fato precisa de wrap-anywhere: ${paragrafo}`).toContain(
      "wrap-anywhere",
    );
    // Mesma armadilha do 8e6220a: as duas regras com a mesma especificidade e
    // o break-word vencendo a quebra forçada.
    expect(paragrafo).not.toContain("break-words");
  });

  it("régua 3: as colunas que podem vazar para a página têm min-w-0", () => {
    const fonte = ler(LAYOUT);

    // Coluna da conversa — protegida pelo f7b1ef4, é a que o #1802 aponta.
    expect(fonte).toMatch(/h-full min-h-0 min-w-0 flex-col md:flex/);

    const coluna = fonte.split("\n").find((l) => l.includes("xl:block"));
    expect(coluna, "não achei a coluna do CRM no layout").toBeDefined();
    expect(coluna, "a coluna do CRM (a última do grid) precisa de min-w-0").toContain("min-w-0");
    expect(coluna).toContain("hidden");
  });
});
