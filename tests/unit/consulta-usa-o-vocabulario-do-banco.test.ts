import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { PROVEDORES_DE_AGENDA } from "@/lib/agenda/tipos";

const RAIZ = process.cwd();

const COLUNAS_FECHADAS: ReadonlyArray<{
  tabela: string;
  coluna: string;
  valores: ReadonlyArray<string>;
  simbolo: string;
}> = [
  {
    tabela: "calendar_connections",
    coluna: "provider",
    valores: PROVEDORES_DE_AGENDA,
    simbolo: "PROVEDORES_DE_AGENDA",
  },
];

function arquivos(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : arquivos(p);
    return e.isFile() && /\.tsx?$/.test(p) ? [p] : [];
  });
}

/** Apaga o conteúdo de linhas que são só comentário, preservando as quebras. */
function semComentarios(fonte: string): string {
  return fonte
    .split("\n")
    .map((l) => (/^\s*(\/\/|\/\*|\*)/.test(l) ? "" : l))
    .join("\n");
}

interface Achado {
  onde: string;
  tabela: string;
  coluna: string;
  valor: string;
  simbolo: string;
}

function achados(): Achado[] {
  const out: Achado[] = [];
  for (const dir of ["app", "lib", "components", "workers"]) {
    for (const arquivo of arquivos(path.join(RAIZ, dir))) {
      // `database.types.ts` é gerado e nomeia toda coluna de todo tabela; ele
      // não faz consulta nenhuma.
      if (arquivo.endsWith("database.types.ts")) continue;
      const fonte = semComentarios(fs.readFileSync(arquivo, "utf8"));
      const rel = path.relative(RAIZ, arquivo);
      for (const alvo of COLUNAS_FECHADAS) {
        if (!fonte.includes(alvo.tabela)) continue;
        const padrao = new RegExp(`\\.eq\\(\\s*"${alvo.coluna}"\\s*,\\s*"([a-z0-9_]+)"`, "g");
        for (const m of fonte.matchAll(padrao)) {
          const valor = m[1] as string;
          if (alvo.valores.includes(valor)) continue;
          const linha = fonte.slice(0, m.index ?? 0).split("\n").length;
          out.push({
            onde: `${rel}:${linha}`,
            tabela: alvo.tabela,
            coluna: alvo.coluna,
            valor,
            simbolo: alvo.simbolo,
          });
        }
      }
    }
  }
  return out;
}

describe("consulta filtra por valor que a coluna pode ter", () => {
  it("a varredura conhece o vocabulário e enxerga os arquivos", () => {
    // Controle do instrumento. Sem isto, uma constante esvaziada ou um diretório
    // renomeado deixaria o gate verde por não medir nada.
    expect(PROVEDORES_DE_AGENDA.length).toBeGreaterThan(0);
    expect(PROVEDORES_DE_AGENDA).toContain("google_calendar");
    expect(arquivos(path.join(RAIZ, "app")).length).toBeGreaterThan(100);
  });

  it("a sonda distingue o literal errado do certo, e não invade outra tabela", () => {
    const padrao = /\.eq\(\s*"provider"\s*,\s*"([a-z0-9_]+)"/;
    expect(padrao.exec('.eq("provider", "google")')?.[1]).toBe("google");
    expect(PROVEDORES_DE_AGENDA.includes("google" as never)).toBe(false);
    expect(PROVEDORES_DE_AGENDA.includes("google_calendar")).toBe(true);
  });

  it("nenhuma consulta filtra por valor que o CHECK proíbe", () => {
    const lista = achados().map(
      (a) => `${a.onde} → .eq("${a.coluna}", "${a.valor}") em ${a.tabela}`,
    );
    expect(
      lista,
      "Este literal NÃO PODE existir na coluna: o CHECK do schema o proíbe, então a " +
        "consulta casa zero linhas POR CONSTRUÇÃO — não 'às vezes'. Foi assim que a " +
        "conexão do Google ficou invisível na v1.9.0: gravada como `google_calendar`, " +
        "lida como `google`, em três lugares. O botão de conectar não sumia, a ida ao " +
        "Google não saía, e desconectar dava 404. Use a constante " +
        "`PROVEDORES_DE_AGENDA` (ou `PROVEDOR_GOOGLE`) em vez do literal — símbolo " +
        "compartilhado é o que faz o compilador conferir por você.",
    ).toEqual([]);
  });
});
