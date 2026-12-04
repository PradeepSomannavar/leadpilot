import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { PROVEDORES_DE_AGENDA } from "@/lib/agenda/tipos";

const ROOT = process.cwd();

const COLUMNS_CLOSED: ReadonlyArray<{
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

function files(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : files(p);
    return e.isFile() && /\.tsx?$/.test(p) ? [p] : [];
  });
}


function withoutComments(source: string): string {
  return source
    .split("\n")
    .map((l) => (/^\s*(\/\/|\/\*|\*)/.test(l) ? "" : l))
    .join("\n");
}

interface Find {
  onde: string;
  tabela: string;
  coluna: string;
  valor: string;
  simbolo: string;
}

function achados(): Find[] {
  const out: Find[] = [];
  for (const dir of ["app", "lib", "components", "workers"]) {
    for (const file of files(path.join(ROOT, dir))) {


      if (file.endsWith("database.types.ts")) continue;
      const source = withoutComments(fs.readFileSync(file, "utf8"));
      const rel = path.relative(ROOT, file);
      for (const target of COLUMNS_CLOSED) {
        if (!source.includes(target.tabela)) continue;
        const pattern = new RegExp(`\\.eq\\(\\s*"${target.coluna}"\\s*,\\s*"([a-z0-9_]+)"`, "g");
        for (const m of source.matchAll(pattern)) {
          const value = m[1] as string;
          if (target.valores.includes(value)) continue;
          const row = source.slice(0, m.index ?? 0).split("\n").length;
          out.push({
            onde: `${rel}:${row}`,
            tabela: target.tabela,
            coluna: target.coluna,
            valor: value,
            simbolo: target.simbolo,
          });
        }
      }
    }
  }
  return out;
}

describe("query filters by value that the column can have", () => {
  it("the scan knows the vocabulary and sees the files", () => {


    expect(PROVEDORES_DE_AGENDA.length).toBeGreaterThan(0);
    expect(PROVEDORES_DE_AGENDA).toContain("google_calendar");
    expect(files(path.join(ROOT, "app")).length).toBeGreaterThan(100);
  });

  it("the probe distinguishes the wrong literal from the right one, and does not invade another table", () => {
    const pattern = /\.eq\(\s*"provider"\s*,\s*"([a-z0-9_]+)"/;
    expect(pattern.exec('.eq("provider", "google")')?.[1]).toBe("google");
    expect(PROVEDORES_DE_AGENDA.includes("google" as never)).toBe(false);
    expect(PROVEDORES_DE_AGENDA.includes("google_calendar")).toBe(true);
  });

  it("no query filters by value that CHECK prohibits", () => {
    const list = achados().map(
      (a) => `${a.onde} → .eq("${a.coluna}", "${a.valor}") em ${a.tabela}`,
    );
    expect(
      list,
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
