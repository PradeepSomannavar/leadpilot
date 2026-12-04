import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

import { LEITORES_DA_DESCRICAO } from "@/lib/messaging/media/leitura-adiada";

const ROOT = join(__dirname, "..", "..");
const RAIZES = ["lib", "app", "workers", "components", "hooks"];

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : files(p);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
}


const FORMS_SQL_THAT_NOT_READ = [
  /add column if not exists media_derived_text text/,
  /media_derived_text\s*=\s*null/,
  /media_derived_text is not null/,
];

function leitoresInSql(sql: string): string[] {
  return sql
    .split("\n")
    .map((row, i) => ({ codigo: row.replace(/--.*$/, ""), n: i + 1 }))
    .filter(({ codigo: code }) => code.includes("media_derived_text"))
    .filter(({ codigo: code }) => !FORMS_SQL_THAT_NOT_READ.some((f) => f.test(code)))
    .map(({ codigo: code, n }) => `baseline.sql:${n}: ${code.trim()}`);
}

describe("media description readers × lock predicate", () => {
  const achados = RAIZES.flatMap((r) => files(join(ROOT, r)))
    .filter((p) => !p.endsWith("database.types.ts"))
    .filter((p) => readFileSync(p, "utf8").includes("media_derived_text"))
    .map((p) => relative(ROOT, p).split("\\").join("/"))
    .sort();

  it("scan sees readers (positive control)", () => {
    expect(achados).toContain("lib/agent-engine/edge/crm/get-lead-context.ts");
  });

  it("the map is exactly the set of files that touch the column", () => {
    const mapeados = Object.keys(LEITORES_DA_DESCRICAO).sort();
    expect(
      achados,
      "Arquivo novo lê media_derived_text sem entrada em LEITORES_DA_DESCRICAO " +
        "(lib/messaging/media/leitura-adiada.ts), ou a entrada ficou para um arquivo que não lê mais. " +
        "Diga qual componente de haLeitorDaDescricao cobre o leitor novo; se nenhum cobre, some-o ao predicado.",
    ).toEqual(mapeados);
  });

  it("baseline.sql: no readers in SQL outside the map", () => {
    const sql = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");
    expect(sql, "a varredura do SQL não enxerga a coluna (controle positivo)").toContain(
      "add column if not exists media_derived_text text",
    );
    expect(
      leitoresInSql(sql),
      "Função, view ou coluna gerada do baseline lê media_derived_text. Diga em LEITORES_DA_DESCRICAO " +
        "qual componente de haLeitorDaDescricao a cobre (ou some-a ao predicado) e acrescente a forma aqui.",
    ).toEqual([]);
  });

  it("control: a reader in SQL is accused", () => {
    expect(leitoresInSql("create view v as select m.media_derived_text from public.messages m;")).toHaveLength(1);
    expect(leitoresInSql("  -- comentário que cita media_derived_text\nupdate m set media_derived_text = null;")).toEqual([]);
  });
});
