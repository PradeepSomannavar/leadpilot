import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(process.cwd(), "supabase");


interface Definition {
  valores: Set<string>;
  origem: string;
}

function withoutComments(sql: string): string {
  let output = "";
  let i = 0;
  let inString = false;
  while (i < sql.length) {
    const c = sql[i]!;
    if (inString) {
      output += c;
      if (c === "'") {
        if (sql[i + 1] === "'") {
          output += "'";
          i += 2;
          continue;
        }
        inString = false;
      }
      i++;
      continue;
    }
    if (c === "'") {
      inString = true;
      output += c;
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
    output += c;
    i++;
  }
  return output;
}

function bodyCheck(sql: string, indexDoOpens: number): string | null {
  let level = 0;
  let inString = false;
  for (let i = indexDoOpens; i < sql.length; i++) {
    const c = sql[i]!;
    if (inString) {
      if (c === "'") {
        if (sql[i + 1] === "'") {
          i++;
          continue;
        }
        inString = false;
      }
      continue;
    }
    if (c === "'") {
      inString = true;
      continue;
    }
    if (c === "(") level++;
    else if (c === ")") {
      level--;
      if (level === 0) return sql.slice(indexDoOpens + 1, i);
    }
  }
  return null;
}

function literalsOf(body: string): Set<string> {
  return new Set(
    [...body.matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1]!.replace(/''/g, "'")),
  );
}

const DEFINE = /\bconstraint\s+"?([a-z0-9_]+)"?\s+check\s*\(/gi;
const DROPS = /\bdrop\s+constraint\s+(?:if\s+exists\s+)?"?([a-z0-9_]+)"?/gi;


function apply(state: Map<string, Definition>, sqlBruto: string, origin: string): void {
  const sql = withoutComments(sqlBruto);
  const events: Array<{ pos: number; nome: string; valores: Set<string> | null }> = [];
  for (const m of sql.matchAll(DEFINE)) {
    const body = bodyCheck(sql, m.index + m[0].length - 1);
    if (body === null) continue;
    events.push({ pos: m.index, nome: m[1]!.toLowerCase(), valores: literalsOf(body) });
  }
  for (const m of sql.matchAll(DROPS)) {
    events.push({ pos: m.index, nome: m[1]!.toLowerCase(), valores: null });
  }
  for (const e of events.sort((a, b) => a.pos - b.pos)) {
    if (e.valores === null) state.delete(e.nome);
    else state.set(e.nome, { valores: e.valores, origem: origin });
  }
}

const inChain = (() => {
  const acc = new Map<string, Definition>();
  for (const file of readdirSync(join(ROOT, "migrations"))
    .filter((f) => f.endsWith(".sql"))
    .sort())
    apply(acc, readFileSync(join(ROOT, "migrations", file), "utf8"), file);
  return acc;
})();

const inBaseline = (() => {
  const acc = new Map<string, Definition>();
  apply(acc, readFileSync(join(ROOT, "baseline.sql"), "utf8"), "baseline.sql");
  return acc;
})();

const ordered = (s: Set<string>): string[] => [...s].sort();

describe("CHECK vocabulary — the migration chain and the baseline say the same", () => {
  it("the probe is alive — measures true constraint on both sides", () => {
    expect(inChain.size, "nenhuma constraint nomeada na cadeia").toBeGreaterThan(80);
    expect(inBaseline.size, "nenhuma constraint nomeada no baseline").toBeGreaterThan(120);

    const common = [...inChain.keys()].filter((n) => inBaseline.has(n));
    expect(common.length, "nada em comum — os dois lados deixaram de se encontrar").toBeGreaterThan(
      80,
    );
    const literals = common.reduce((n, c) => n + inChain.get(c)!.valores.size, 0);
    expect(literals, "as constraints em comum não têm valor nenhum").toBeGreaterThan(250);
  });

  it("the instrument sees both notations, the comment and the difference in both directions", () => {
    const read = (sql: string) => {
      const m = new Map<string, Definition>();
      apply(m, sql, "sintético");
      return m;
    };

    const hand = read("alter table t add constraint c_check check (p in ('waha', 'zernio'));");
    const dump = read(
      `CREATE TABLE "t" (\n  CONSTRAINT "c_check" CHECK (("p" = ANY (ARRAY['waha'::"text", 'zernio'::"text"])))\n);`,
    );
    expect(ordered(hand.get("c_check")!.valores)).toEqual(["waha", "zernio"]);
    expect(ordered(dump.get("c_check")!.valores)).toEqual(ordered(hand.get("c_check")!.valores));



    const comentado = read(
      "alter table t add constraint c_check check (p in (\n" +
        "  'waha',\n" +
        "  -- 'zernio_social' (migration 0343) entra aqui; não é valor, é prosa\n" +
        "  'wacalls'\n" +
        "));",
    );
    expect(ordered(comentado.get("c_check")!.valores)).toEqual(["wacalls", "waha"]);



    const a = read("alter table t add constraint c_check check (p in ('a','b','c'));");
    const b = read("alter table t add constraint c_check check (p in ('a','b','d'));");
    expect(a.get("c_check")!.valores.size).toEqual(b.get("c_check")!.valores.size);
    expect(ordered(a.get("c_check")!.valores)).not.toEqual(ordered(b.get("c_check")!.valores));



    expect(read("select 1;").has("c_check")).toBe(false);

    expect(
      read(
        "alter table t add constraint c_check check (p in ('a'));\n" +
          "alter table t drop constraint if exists c_check;",
      ).has("c_check"),
    ).toBe(false);

    expect(
      ordered(
        read(
          "alter table t add constraint c_check check (p in ('a'));\n" +
            "alter table t drop constraint if exists c_check;\n" +
            "alter table t add constraint c_check check (p in ('a','b'));",
        ).get("c_check")!.valores,
      ),
    ).toEqual(["a", "b"]);
  });

  it("every constraint that the chain names reaches the baseline", () => {
    const absent = [...inChain.entries()]
      .filter(([name]) => !inBaseline.has(name))
      .map(([name, d]) => `${name} (última em ${d.origem})`);

    expect(
      absent,
      "Uma migration cria a constraint e o apêndice do baseline.sql não a recebeu.\n" +
        "Quem aplica a cadeia ganha a proteção; quem instala pelo kit self-host — que aplica\n" +
        "SÓ o baseline — fica sem ela, e `pnpm test:db` não vê, porque ele também só aplica o\n" +
        "baseline. Acrescente o bloco idempotente (`drop constraint if exists` + `add constraint`)\n" +
        "ao apêndice, na mesma mudança.\n",
    ).toEqual([]);
  });

  it("the vocabulary of the last definition in the chain is the same as the baseline, value by value", () => {
    const divergentes: string[] = [];
    for (const [name, ofChain] of inChain) {
      const baseline = inBaseline.get(name);
      if (baseline === undefined) continue;
      const missing = ordered(baseline.valores).filter((v) => !ofChain.valores.has(v));
      const sobrando = ordered(ofChain.valores).filter((v) => !baseline.valores.has(v));
      if (missing.length === 0 && sobrando.length === 0) continue;
      divergentes.push(
        `${name} — na cadeia (${ofChain.origem}) sobra: ${sobrando.join(", ") || "(nada)"}; ` +
          `falta: ${missing.join(", ") || "(nada)"}`,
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
