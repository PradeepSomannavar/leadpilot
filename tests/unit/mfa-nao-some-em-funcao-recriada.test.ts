import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const BASELINE = join(ROOT, "supabase", "baseline.sql");
const MIGRATIONS = join(ROOT, "supabase", "migrations");


const PORTAO = "fn_session_mfa_proven";

const OPENING = /create\s+or\s+replace\s+function\s+public\.([a-z0-9_]+)\s*\(/gi;

interface Definition {
  funcao: string;
  origem: string;

  posicao: number;
  temPortao: boolean;
}


const OPENS_BODY = /\bas\s+(\$[a-z0-9_]*\$)/gi;

function endBody(sql: string, start: number): number {
  OPENS_BODY.lastIndex = start;
  const a = OPENS_BODY.exec(sql);
  if (a) {
    const closes = sql.indexOf(a[1]!, a.index + a[0].length);
    if (closes !== -1) return closes;
  }
  const end = sql.indexOf("$$;", start);
  return end === -1 ? sql.length : end;
}

function definitionsOf(sql: string, origin: string, base: number): Definition[] {
  const achados: Definition[] = [];
  OPENING.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = OPENING.exec(sql)) !== null) {
    const body = sql.slice(m.index, endBody(sql, m.index));
    achados.push({
      funcao: m[1]!,
      origem: origin,
      posicao: base + m.index,
      temPortao: body.includes(PORTAO),
    });
  }
  return achados;
}

function losses(definitions: Definition[]): Array<{ funcao: string; tinhaEm: string; perdeuEm: string }> {
  const byFunction = new Map<string, Definition[]>();
  for (const d of definitions) {
    (byFunction.get(d.funcao) ?? byFunction.set(d.funcao, []).get(d.funcao)!).push(d);
  }

  const output: Array<{ funcao: string; tinhaEm: string; perdeuEm: string }> = [];
  for (const [functionValue, list] of byFunction) {
    const ordenadas = [...list].sort((a, b) => a.posicao - b.posicao);
    const last = ordenadas[ordenadas.length - 1]!;
    if (last.temPortao) continue;
    const previousWithPortao = ordenadas.slice(0, -1).find((d) => d.temPortao);
    if (!previousWithPortao) continue;
    output.push({ funcao: functionValue, tinhaEm: previousWithPortao.origem, perdeuEm: last.origem });
  }
  return output.sort((a, b) => a.funcao.localeCompare(b.funcao));
}

function report(list: ReturnType<typeof losses>): string {
  return list
    .map(
      (p) =>
        `  public.${p.funcao}: tinha o portão em ${p.tinhaEm} e a definição que VALE (${p.perdeuEm}) não tem`,
    )
    .join("\n");
}

const baseline = readFileSync(BASELINE, "utf-8");
const definitionsBaseline = definitionsOf(baseline, "supabase/baseline.sql", 0);


const filesOfMigration = readdirSync(MIGRATIONS)
  .filter((f) => f.endsWith(".sql"))
  .sort();

const definitionsOfMigrations = filesOfMigration.flatMap((file, i) =>
  definitionsOf(
    readFileSync(join(MIGRATIONS, file), "utf-8"),
    `supabase/migrations/${file}`,


    (i + 1) * 10_000_000,
  ),
);

describe("recreating a role does not delete its MFA gate", () => {
  it("the instrument sees: there are gates to lose in both artifacts", () => {
    expect(
      definitionsBaseline.filter((d) => d.temPortao).length,
      "a sonda não achou portão NENHUM no baseline: ou o parser quebrou, ou o portão mudou de nome — em qualquer dos casos esta cerca está medindo o vazio",
    ).toBeGreaterThan(5);
    expect(
      definitionsOfMigrations.filter((d) => d.temPortao).length,
      "a sonda não achou portão nenhum nas migrations: mesma cegueira, no artefato que o clone replica",
    ).toBeGreaterThan(0);

    const recriadas = new Set(
      definitionsBaseline
        .filter((d, _, all) => all.filter((o) => o.funcao === d.funcao).length > 1)
        .map((d) => d.funcao),
    );
    expect(recriadas.size).toBeGreaterThan(0);
  });

  it("the cut respects the delimiter: the gate of the next function is not borrowed", () => {
    const sql = [
      "create or replace function public.fn_a() returns void language plpgsql as $function$",
      "begin perform 1; end;",
      "$function$;",
      "create or replace function public.fn_b() returns void language plpgsql as $$",
      "begin if not public.fn_session_mfa_proven() then raise exception 'mfa'; end if; end;",
      "$$;",
    ].join("\n");
    const [a, b] = definitionsOf(sql, "teste", 0);
    expect(a).toMatchObject({ funcao: "fn_a", temPortao: false });
    expect(b).toMatchObject({ funcao: "fn_b", temPortao: true });
  });

  it("in baseline.sql — this is what update.sh re-applies to those who have already installed it", () => {
    const list = losses(definitionsBaseline);
    expect(
      list,
      "uma função que tinha portão de MFA perdeu-o na definição que vale. Isto NÃO é só um teste: o `update.sh` re-aplica este arquivo, então a atualização REMOVE de quem já rodava uma proteção que ele tinha — e o espelho migration↔baseline continua fiel, carregando o defeito.\n" +
        report(list) +
        "\nConserte DERIVANDO da definição em vigor em vez de reescrever a partir da original.",
    ).toEqual([]);
  });

  it("in the migration chain — this is what a clone replicates in order", () => {
    const list = losses(definitionsOfMigrations);
    expect(
      list,
      "uma migration recriou uma função e deixou cair o portão de MFA que outra migration anterior tinha posto:\n" +
        report(list) +
        "\nA forward-fix é derivar da versão em vigor — `create or replace` troca a definição inteira e não avisa o que sumiu.",
    ).toEqual([]);
  });
});
