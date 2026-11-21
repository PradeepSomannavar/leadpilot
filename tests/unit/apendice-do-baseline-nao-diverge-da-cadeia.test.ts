import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = join(process.cwd(), "supabase");
const BASELINE = readFileSync(join(RAIZ, "baseline.sql"), "utf8");

/** Primeira marca de apêndice: daí para baixo, tudo é escrito à mão. */
// sonda-do-baseline: primeira-de-proposito — a fronteira dump/apêndice É a primeira marca; é a ordem do arquivo que esta sonda mede, não uma definição.
const INICIO_DO_APENDICE = BASELINE.search(/^-- ---- .* \(migration \d+\) ----/m);

function semComentarios(sql: string): string {
  return (
    sql
      .split("\n")
      .map((l) => l.replace(/--.*$/, ""))
      .join(" ")
      // A MARCA DO DELIMITADOR é escolha de quem escreveu, não semântica: o
      // baseline usa `$fn$` onde a migration usa `$$`, e o Postgres executa o
      // mesmo corpo. Uniformizar aqui evita um vermelho que não fala de nada.
      .replace(/\$[a-z_]*\$/gi, "$$$$")
      .replace(/\s+/g, " ")
      // Espaço colado ou não em `(`, `)` e `,` também é estilo — o `pg_dump` e a
      // mão humana discordam nisso o tempo todo.
      .replace(/\s*([(),])\s*/g, "$1")
      .trim()
  );
}

function definicoes(texto: string): Map<string, { corpo: string; pos: number }> {
  const achadas = new Map<string, { corpo: string; pos: number }>();
  const re = /create or replace function public\.(fn_[a-z_]+)\s*\(/gi;
  for (let m = re.exec(texto); m !== null; m = re.exec(texto)) {
    const abertura = /\$([a-z_]*)\$/i.exec(texto.slice(m.index, m.index + 600));
    if (!abertura) continue;
    const marca = abertura[0];
    const fim = texto.indexOf(marca, m.index + abertura.index + marca.length);
    if (fim === -1) continue;
    // A ÚLTIMA vence, que é a que o Postgres deixa de pé.
    achadas.set(m[1]!.toLowerCase(), {
      corpo: semComentarios(texto.slice(m.index, fim + marca.length)),
      pos: m.index,
    });
  }
  return achadas;
}

const cadeia = (() => {
  const acc = new Map<string, { corpo: string; pos: number }>();
  for (const arquivo of readdirSync(join(RAIZ, "migrations"))
    .filter((f) => f.endsWith(".sql"))
    .sort())
    for (const [nome, def] of definicoes(readFileSync(join(RAIZ, "migrations", arquivo), "utf8")))
      acc.set(nome, def);
  return acc;
})();
const noBaseline = definicoes(BASELINE);

describe("apêndice do baseline não diverge da cadeia de migrations", () => {
  it("a sonda está viva — o apêndice existe e tem função escrita à mão", () => {
    // Sem este controle, um `search` que voltasse -1 faria o conjunto medido
    // ficar vazio e o caso abaixo passar por vacuidade.
    expect(
      INICIO_DO_APENDICE,
      "nenhuma marca `-- ---- … (migration N) ----` no baseline",
    ).toBeGreaterThan(0);
    const doApendice = [...noBaseline.entries()].filter(([, d]) => d.pos > INICIO_DO_APENDICE);
    expect(
      doApendice.length,
      "nenhuma função no apêndice — o parser mudou de forma?",
    ).toBeGreaterThan(5);
  });

  it("toda função escrita à mão no apêndice tem o mesmo corpo da última definição na cadeia", () => {
    const divergentes: string[] = [];
    for (const [nome, def] of noBaseline) {
      if (def.pos <= INICIO_DO_APENDICE) continue; // veio do pg_dump: reformatado, não comparável
      const naCadeia = cadeia.get(nome);
      if (!naCadeia) continue; // só no baseline: fora do escopo desta regra
      if (naCadeia.corpo !== def.corpo) divergentes.push(nome);
    }
    expect(
      divergentes,
      "A última definição na CADEIA difere da do APÊNDICE. Quem aplica as migrations recebe " +
        "um corpo, quem aplica o baseline recebe outro — e nenhum gate vê, porque `test:db` só " +
        "aplica o baseline. Causa típica: uma migration POSTERIOR redefiniu a função com o corpo " +
        "de antes de um conserto (assinatura igual ⇒ `create or replace` sobrescreve). Derive o " +
        "apêndice da migration em vez de reescrevê-lo.\n",
    ).toEqual([]);
  });
});
