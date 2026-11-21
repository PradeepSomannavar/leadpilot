import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { relativoEmBarraNormal } from "./helpers/caminho";

const RAIZ = join(process.cwd(), "supabase");
const CADEIA = join(RAIZ, "migrations");
const BASELINE = join(RAIZ, "baseline.sql");

type Indice = {
  arquivo: string;
  linha: number;
  nome: string;
  ignoraMesclado: boolean;
};

function semComentarios(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, "").replace(/--[^\n]*/g, "");
}

function declaracoes(sql: string): { texto: string; linha: number }[] {
  const linhas = semComentarios(sql).split("\n");
  const achadas: { texto: string; linha: number }[] = [];
  for (let i = 0; i < linhas.length; i++) {
    const primeira = linhas[i] ?? "";
    if (!/^\s*create\s+unique\s+index\b/i.test(primeira)) continue;
    let texto = primeira;
    let fim = i;
    while (!texto.includes(";") && fim + 1 < linhas.length) {
      fim++;
      texto += " " + (linhas[fim] ?? "");
    }
    achadas.push({ texto, linha: i + 1 });
    i = fim;
  }
  return achadas;
}

function normalizar(texto: string): string {
  return texto.toLowerCase().replace(/"/g, "").replace(/\s+/g, " ").trim();
}

export function varrer(nomeDoArquivo: string, sql: string): Indice[] {
  return declaracoes(sql).flatMap(({ texto, linha }) => {
    const n = normalizar(texto);
    if (!/\bon public\.contacts\b/.test(n)) return [];
    if (/\(\s*organization_id\s*,\s*id\s*\)/.test(n)) return [];
    return [
      {
        arquivo: nomeDoArquivo,
        linha,
        nome: /create unique index(?: if not exists)? ([a-z0-9_]+)/.exec(n)?.[1] ?? "(no name)",
        ignoraMesclado: n.includes("is_merged_into is null"),
      },
    ];
  });
}

const ARQUIVOS = [
  ...readdirSync(CADEIA)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => join(CADEIA, f)),
  BASELINE,
];

const CORPUS = ARQUIVOS.flatMap((caminho) =>
  varrer(relativoEmBarraNormal(process.cwd(), caminho), readFileSync(caminho, "utf8")),
);

describe("índice único de identidade em public.contacts", () => {
  it("ignora a ficha mesclada — na cadeia e no baseline", () => {
    const semGuarda = CORPUS.filter((i) => !i.ignoraMesclado).map(
      (i) => `${i.arquivo}:${i.linha} — ${i.nome} cria índice único sem "where is_merged_into is null"`,
    );
    expect(semGuarda).toEqual([]);
  });

  it("enxerga o corpus que existe — varredura que não acha nada é varredura que não olhou", () => {
    expect(CORPUS.length).toBeGreaterThanOrEqual(5);
    expect(CORPUS.some((i) => i.arquivo.includes("migrations/"))).toBe(true);
    expect(CORPUS.some((i) => i.arquivo.endsWith("baseline.sql"))).toBe(true);
  });

  it("acusa o defeito e absolve o conserto", () => {
    const defeito =
      "create unique index if not exists contacts_org_social_identity_unique\n  on public.contacts (organization_id, social_identity);\n";
    const conserto =
      "create unique index if not exists contacts_org_social_identity_unique\n  on public.contacts (organization_id, social_identity)\n  where is_merged_into is null;\n";
    // O mesmo índice como o `pg_dump` o despeja: guarda na MESMA linha, em
    // maiúsculas e entre aspas.
    const despejo =
      'CREATE UNIQUE INDEX IF NOT EXISTS "uniq_contacts_org_phone" ON "public"."contacts" USING "btree" ("organization_id", "phone_number") WHERE (("phone_number" IS NOT NULL) AND ("is_merged_into" IS NULL));\n';

    const noDefeito = varrer("defeito.sql", defeito);
    expect(noDefeito.map((i) => i.nome)).toEqual(["contacts_org_social_identity_unique"]);
    expect(noDefeito.map((i) => i.ignoraMesclado)).toEqual([false]);

    expect(varrer("conserto.sql", conserto).map((i) => i.ignoraMesclado)).toEqual([true]);
    expect(varrer("despejo.sql", despejo).map((i) => i.ignoraMesclado)).toEqual([true]);

    expect(varrer("prosa.sql", `-- ${defeito}`)).toEqual([]);
    expect(varrer("outro_alvo.sql", "create unique index if not exists x on public.contacts_arquivo (organization_id);")).toEqual(
      [],
    );
  });
});
