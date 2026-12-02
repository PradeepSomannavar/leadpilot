import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { relativoEmBarraNormal } from "./helpers/caminho";

const ROOT = join(process.cwd(), "supabase");
const CHAIN = join(ROOT, "migrations");
const BASELINE = join(ROOT, "baseline.sql");

type Index = {
  arquivo: string;
  linha: number;
  nome: string;
  ignoraMesclado: boolean;
};

function withoutComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, "").replace(/--[^\n]*/g, "");
}

function declarations(sql: string): { texto: string; linha: number }[] {
  const rows = withoutComments(sql).split("\n");
  const achadas: { texto: string; linha: number }[] = [];
  for (let i = 0; i < rows.length; i++) {
    const first = rows[i] ?? "";
    if (!/^\s*create\s+unique\s+index\b/i.test(first)) continue;
    let text = first;
    let end = i;
    while (!text.includes(";") && end + 1 < rows.length) {
      end++;
      text += " " + (rows[end] ?? "");
    }
    achadas.push({ texto: text, linha: i + 1 });
    i = end;
  }
  return achadas;
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/"/g, "").replace(/\s+/g, " ").trim();
}

export function varrer(nameDoFile: string, sql: string): Index[] {
  return declarations(sql).flatMap(({ texto: text, linha: row }) => {
    const n = normalize(text);
    if (!/\bon public\.contacts\b/.test(n)) return [];
    if (/\(\s*organization_id\s*,\s*id\s*\)/.test(n)) return [];
    return [
      {
        arquivo: nameDoFile,
        linha: row,
        nome: /create unique index(?: if not exists)? ([a-z0-9_]+)/.exec(n)?.[1] ?? "(no name)",
        ignoraMesclado: n.includes("is_merged_into is null"),
      },
    ];
  });
}

const FILES = [
  ...readdirSync(CHAIN)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => join(CHAIN, f)),
  BASELINE,
];

const CORPUS = FILES.flatMap((path) =>
  varrer(relativoEmBarraNormal(process.cwd(), path), readFileSync(path, "utf8")),
);

describe("unique identity index on public.contacts", () => {
  it("ignore the merged record — in the chain and in the baseline", () => {
    const withoutStores = CORPUS.filter((i) => !i.ignoraMesclado).map(
      (i) => `${i.arquivo}:${i.linha} — ${i.nome} cria índice único sem "where is_merged_into is null"`,
    );
    expect(withoutStores).toEqual([]);
  });

  it("sees the corpus that exists — a scan that finds nothing is a scan that didn’t look", () => {
    expect(CORPUS.length).toBeGreaterThanOrEqual(5);
    expect(CORPUS.some((i) => i.arquivo.includes("migrations/"))).toBe(true);
    expect(CORPUS.some((i) => i.arquivo.endsWith("baseline.sql"))).toBe(true);
  });

  it("accuses the defect and absolves the repair", () => {
    const defect =
      "create unique index if not exists contacts_org_social_identity_unique\n  on public.contacts (organization_id, social_identity);\n";
    const repair =
      "create unique index if not exists contacts_org_social_identity_unique\n  on public.contacts (organization_id, social_identity)\n  where is_merged_into is null;\n";


    const despejo =
      'CREATE UNIQUE INDEX IF NOT EXISTS "uniq_contacts_org_phone" ON "public"."contacts" USING "btree" ("organization_id", "phone_number") WHERE (("phone_number" IS NOT NULL) AND ("is_merged_into" IS NULL));\n';

    const inDefect = varrer("defeito.sql", defect);
    expect(inDefect.map((i) => i.nome)).toEqual(["contacts_org_social_identity_unique"]);
    expect(inDefect.map((i) => i.ignoraMesclado)).toEqual([false]);

    expect(varrer("conserto.sql", repair).map((i) => i.ignoraMesclado)).toEqual([true]);
    expect(varrer("despejo.sql", despejo).map((i) => i.ignoraMesclado)).toEqual([true]);

    expect(varrer("prosa.sql", `-- ${defect}`)).toEqual([]);
    expect(varrer("outro_alvo.sql", "create unique index if not exists x on public.contacts_arquivo (organization_id);")).toEqual(
      [],
    );
  });
});
