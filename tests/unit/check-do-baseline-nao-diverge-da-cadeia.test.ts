import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = join(process.cwd(), "supabase");

/** A definição de uma constraint que sobreviveu a tudo o que veio depois dela. */
interface Definicao {
  valores: Set<string>;
  origem: string;
}

function semComentarios(sql: string): string {
  let saida = "";
  let i = 0;
  let emString = false;
  while (i < sql.length) {
    const c = sql[i]!;
    if (emString) {
      saida += c;
      if (c === "'") {
        if (sql[i + 1] === "'") {
          saida += "'";
          i += 2;
          continue;
        }
        emString = false;
      }
      i++;
      continue;
    }
    if (c === "'") {
      emString = true;
      saida += c;
      i++;
      continue;
    }
    if (c === "-" && sql[i + 1] === "-") {
      while (i < sql.length && sql[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && sql[i + 1] === "*") {
      i += 2;
      while (i < sql.length && !(sql[i] === "*" && sql[i + 1] === "/")) i++;
      i += 2;
      continue;
    }
    saida += c;
    i++;
  }
  return saida;
}

function corpoDoCheck(sql: string, indiceDoAbre: number): string | null {
  let nivel = 0;
  let emString = false;
  for (let i = indiceDoAbre; i < sql.length; i++) {
    const c = sql[i]!;
    if (emString) {
      if (c === "'") {
        if (sql[i + 1] === "'") {
          i++;
          continue;
        }
        emString = false;
      }
      continue;
    }
    if (c === "'") {
      emString = true;
      continue;
    }
    if (c === "(") nivel++;
    else if (c === ")") {
      nivel--;
      if (nivel === 0) return sql.slice(indiceDoAbre + 1, i);
    }
  }
  return null;
}

function literaisDe(corpo: string): Set<string> {
  return new Set(
    [...corpo.matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1]!.replace(/''/g, "'")),
  );
}

const DEFINE = /\bconstraint\s+"?([a-z0-9_]+)"?\s+check\s*\(/gi;
const DERRUBA = /\bdrop\s+constraint\s+(?:if\s+exists\s+)?"?([a-z0-9_]+)"?/gi;

/** Aplica um arquivo SQL sobre o estado acumulado, na ordem em que ele executa. */
function aplicar(estado: Map<string, Definicao>, sqlBruto: string, origem: string): void {
  const sql = semComentarios(sqlBruto);
  const eventos: Array<{ pos: number; nome: string; valores: Set<string> | null }> = [];
  for (const m of sql.matchAll(DEFINE)) {
    const corpo = corpoDoCheck(sql, m.index + m[0].length - 1);
    if (corpo === null) continue;
    eventos.push({ pos: m.index, nome: m[1]!.toLowerCase(), valores: literaisDe(corpo) });
  }
  for (const m of sql.matchAll(DERRUBA)) {
    eventos.push({ pos: m.index, nome: m[1]!.toLowerCase(), valores: null });
  }
  for (const e of eventos.sort((a, b) => a.pos - b.pos)) {
    if (e.valores === null) estado.delete(e.nome);
    else estado.set(e.nome, { valores: e.valores, origem });
  }
}

const naCadeia = (() => {
  const acc = new Map<string, Definicao>();
  for (const arquivo of readdirSync(join(RAIZ, "migrations"))
    .filter((f) => f.endsWith(".sql"))
    .sort())
    aplicar(acc, readFileSync(join(RAIZ, "migrations", arquivo), "utf8"), arquivo);
  return acc;
})();

const noBaseline = (() => {
  const acc = new Map<string, Definicao>();
  aplicar(acc, readFileSync(join(RAIZ, "baseline.sql"), "utf8"), "baseline.sql");
  return acc;
})();

const ordenado = (s: Set<string>): string[] => [...s].sort();

describe("vocabulário de CHECK — a cadeia de migrations e o baseline dizem o mesmo", () => {
  it("a sonda está viva — mede constraint de verdade nos dois lados", () => {
    expect(naCadeia.size, "nenhuma constraint nomeada na cadeia").toBeGreaterThan(80);
    expect(noBaseline.size, "nenhuma constraint nomeada no baseline").toBeGreaterThan(120);

    const comuns = [...naCadeia.keys()].filter((n) => noBaseline.has(n));
    expect(comuns.length, "nada em comum — os dois lados deixaram de se encontrar").toBeGreaterThan(
      80,
    );
    const literais = comuns.reduce((n, c) => n + naCadeia.get(c)!.valores.size, 0);
    expect(literais, "as constraints em comum não têm valor nenhum").toBeGreaterThan(250);
  });

  it("o instrumento enxerga as duas notações, o comentário e a diferença nos dois sentidos", () => {
    const ler = (sql: string) => {
      const m = new Map<string, Definicao>();
      aplicar(m, sql, "sintético");
      return m;
    };

    const mao = ler("alter table t add constraint c_check check (p in ('waha', 'zernio'));");
    const dump = ler(
      `CREATE TABLE "t" (\n  CONSTRAINT "c_check" CHECK (("p" = ANY (ARRAY['waha'::"text", 'zernio'::"text"])))\n);`,
    );
    expect(ordenado(mao.get("c_check")!.valores)).toEqual(["waha", "zernio"]);
    expect(ordenado(dump.get("c_check")!.valores)).toEqual(ordenado(mao.get("c_check")!.valores));

    // Comentário com parêntese e apóstrofo no meio da lista: o parêntese não pode
    // fechar a lista antes da hora, e a prosa não pode virar valor.
    const comentado = ler(
      "alter table t add constraint c_check check (p in (\n" +
        "  'waha',\n" +
        "  -- 'zernio_social' (migration 0343) entra aqui; não é valor, é prosa\n" +
        "  'wacalls'\n" +
        "));",
    );
    expect(ordenado(comentado.get("c_check")!.valores)).toEqual(["wacalls", "waha"]);

    // CONTAGEM IGUAL NÃO É CONJUNTO IGUAL: três de cada lado, um trocado. Um gate
    // que comparasse `length` estaria verde exatamente aqui.
    const a = ler("alter table t add constraint c_check check (p in ('a','b','c'));");
    const b = ler("alter table t add constraint c_check check (p in ('a','b','d'));");
    expect(a.get("c_check")!.valores.size).toEqual(b.get("c_check")!.valores.size);
    expect(ordenado(a.get("c_check")!.valores)).not.toEqual(ordenado(b.get("c_check")!.valores));

    // Constraint ausente some do mapa — nunca vira entrada de conjunto vazio, que
    // se compararia como "vocabulário vazio" e passaria por igual.
    expect(ler("select 1;").has("c_check")).toBe(false);
    // Derrubada e não reconstruída também some: é o que sobra no banco.
    expect(
      ler(
        "alter table t add constraint c_check check (p in ('a'));\n" +
          "alter table t drop constraint if exists c_check;",
      ).has("c_check"),
    ).toBe(false);
    // A ÚLTIMA definição vence, como no Postgres.
    expect(
      ordenado(
        ler(
          "alter table t add constraint c_check check (p in ('a'));\n" +
            "alter table t drop constraint if exists c_check;\n" +
            "alter table t add constraint c_check check (p in ('a','b'));",
        ).get("c_check")!.valores,
      ),
    ).toEqual(["a", "b"]);
  });

  it("toda constraint que a cadeia nomeia chega ao baseline", () => {
    const ausentes = [...naCadeia.entries()]
      .filter(([nome]) => !noBaseline.has(nome))
      .map(([nome, d]) => `${nome} (última em ${d.origem})`);

    expect(
      ausentes,
      "Uma migration cria a constraint e o apêndice do baseline.sql não a recebeu.\n" +
        "Quem aplica a cadeia ganha a proteção; quem instala pelo kit self-host — que aplica\n" +
        "SÓ o baseline — fica sem ela, e `pnpm test:db` não vê, porque ele também só aplica o\n" +
        "baseline. Acrescente o bloco idempotente (`drop constraint if exists` + `add constraint`)\n" +
        "ao apêndice, na mesma mudança.\n",
    ).toEqual([]);
  });

  it("o vocabulário da última definição da cadeia é o mesmo do baseline, valor a valor", () => {
    const divergentes: string[] = [];
    for (const [nome, daCadeia] of naCadeia) {
      const doBaseline = noBaseline.get(nome);
      if (doBaseline === undefined) continue; // presença é o caso acima
      const faltando = ordenado(doBaseline.valores).filter((v) => !daCadeia.valores.has(v));
      const sobrando = ordenado(daCadeia.valores).filter((v) => !doBaseline.valores.has(v));
      if (faltando.length === 0 && sobrando.length === 0) continue;
      divergentes.push(
        `${nome} — na cadeia (${daCadeia.origem}) sobra: ${sobrando.join(", ") || "(nada)"}; ` +
          `falta: ${faltando.join(", ") || "(nada)"}`,
      );
    }

    expect(
      divergentes,
      "A constraint aceita valores diferentes conforme o caminho de schema.\n" +
        "`sobra` é o que a migration aceita e o baseline recusa: é o caso do PR #963, e o\n" +
        "cliente que instala pela VPS bate 23514 no primeiro uso enquanto aqui passa.\n" +
        "`falta` é o contrário: uma reconstrução na cadeia encolheu o vocabulário, e o clone\n" +
        "que usa `supabase db push` para de aceitar o que já aceitava — em silêncio, porque\n" +
        "quem grava captura o 23514 e segue.\n" +
        "Conserto: acrescente o valor ao bloco canônico do apêndice (UM bloco por constraint),\n" +
        "ou traga uma migration forward-fix com a lista inteira. Editar migration aplicada é\n" +
        "proibido.\n",
    ).toEqual([]);
  });
});
