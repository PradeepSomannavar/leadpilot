import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const DIR_MIGRATIONS = path.join(process.cwd(), "supabase", "migrations");

type Violacao = { arquivo: string; constraint: string; criadaEm: string };

/** Comentários fora: nome de constraint citado em prosa não é constraint. */
function semComentarios(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .map((linha) => {
      const i = linha.indexOf("--");
      return i === -1 ? linha : linha.slice(0, i);
    })
    .join("\n");
}

const ADD = /\badd\s+constraint\s+(?:if\s+not\s+exists\s+)?"?([a-z0-9_]+)"?/gi;
const NOMEADA = /\bconstraint\s+"?([a-z0-9_]+)"?\s+(?:check|unique|primary|foreign|exclude)\b/gi;
const CREATE_TABLE = /create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?"?([a-z0-9_]+)"?\s*\(/gi;
const PALAVRAS_QUE_NAO_SAO_COLUNA = new Set([
  "constraint", "primary", "unique", "foreign", "check", "exclude", "like",
]);

function nomesAutomaticos(sql: string): string[] {
  const nomes: string[] = [];
  for (const m of sql.matchAll(CREATE_TABLE)) {
    const tabela = m[1]!;
    let profundidade = 1;
    let fim = m.index! + m[0].length;
    while (fim < sql.length && profundidade > 0) {
      if (sql[fim] === "(") profundidade++;
      else if (sql[fim] === ")") profundidade--;
      fim++;
    }
    const corpo = sql.slice(m.index! + m[0].length, fim - 1);
    // Colunas separadas por vírgula no nível zero de parênteses.
    const colunas: string[] = [];
    let nivel = 0;
    let inicio = 0;
    for (let i = 0; i < corpo.length; i++) {
      if (corpo[i] === "(") nivel++;
      else if (corpo[i] === ")") nivel--;
      else if (corpo[i] === "," && nivel === 0) {
        colunas.push(corpo.slice(inicio, i));
        inicio = i + 1;
      }
    }
    colunas.push(corpo.slice(inicio));
    for (const col of colunas) {
      const nome = /^\s*"?([a-z0-9_]+)"?\s+[a-z]/i.exec(col)?.[1]?.toLowerCase();
      if (!nome || PALAVRAS_QUE_NAO_SAO_COLUNA.has(nome)) continue;
      if (/\bcheck\s*\(/i.test(col) && !/\bconstraint\b/i.test(col)) {
        nomes.push(`${tabela}_${nome}_check`);
      }
    }
  }
  return nomes;
}

/** O add em `posicao` está protegido dentro do próprio arquivo? */
function protegido(sql: string, nome: string, posicao: number): boolean {
  const antes = sql.slice(0, posicao);
  if (new RegExp(`\\bdrop\\s+constraint\\s+(?:if\\s+exists\\s+)?"?${nome}"?\\b`, "i").test(antes)) {
    return true;
  }
  const abre = antes.search(/do\s+\$\$(?![\s\S]*do\s+\$\$)/i);
  const fechaAntes = antes.search(/end\s*;?\s*\$\$(?![\s\S]*end\s*;?\s*\$\$)/i);
  if (abre === -1 || fechaAntes > abre) return false;
  const depois = sql.slice(posicao);
  const fim = depois.search(/end\s*;?\s*\$\$/i);
  const bloco = sql.slice(abre, fim === -1 ? sql.length : posicao + fim);
  if (/exception\s+when\s+duplicate_object/i.test(bloco)) return true;
  return new RegExp(`conname\\s*=\\s*'${nome}'`, "i").test(sql.slice(abre, posicao));
}

/** O verificador, sobre uma cadeia qualquer — o teste o usa também em cadeia sintética. */
function violacoes(cadeia: Array<{ arquivo: string; sql: string }>): Violacao[] {
  const existentes = new Map<string, string>();
  const achados: Violacao[] = [];
  for (const { arquivo, sql: bruto } of cadeia) {
    const sql = semComentarios(bruto);
    for (const m of sql.matchAll(ADD)) {
      const nome = m[1]!;
      const criadaEm = existentes.get(nome);
      if (criadaEm !== undefined && !protegido(sql, nome, m.index!)) {
        achados.push({ arquivo, constraint: nome, criadaEm });
      }
    }
    for (const m of [...sql.matchAll(ADD), ...sql.matchAll(NOMEADA)]) {
      if (!existentes.has(m[1]!)) existentes.set(m[1]!, arquivo);
    }
    for (const nome of nomesAutomaticos(sql)) {
      if (!existentes.has(nome)) existentes.set(nome, `${arquivo} (nome automático)`);
    }
  }
  return achados;
}

function cadeiaReal(): Array<{ arquivo: string; sql: string }> {
  return readdirSync(DIR_MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    // Prefixo de timestamp de largura fixa: ordem lexicográfica é a ordem de
    // aplicação do Supabase CLI.
    .sort()
    .map((arquivo) => ({ arquivo, sql: readFileSync(path.join(DIR_MIGRATIONS, arquivo), "utf8") }));
}

describe("recriar uma constraint existente derruba a anterior antes", () => {
  it("controle positivo: o parser enxerga a cadeia e o nome automático da 0050", () => {
    const cadeia = cadeiaReal();
    // Sem isto, um erro de caminho devolveria zero arquivo e o caso de baixo
    // passaria sem medir nada.
    expect(cadeia.length).toBeGreaterThan(200);
    const adds = cadeia.reduce((n, { sql }) => n + [...semComentarios(sql).matchAll(ADD)].length, 0);
    expect(adds).toBeGreaterThan(100);
    const zero050 = cadeia.find((c) => c.arquivo.includes("_0050_"));
    expect(zero050, "a 0050 sumiu da pasta").toBeTruthy();
    expect(nomesAutomaticos(semComentarios(zero050!.sql))).toContain("agent_inbox_items_kind_check");
  });

  it("controle de vivacidade: o verificador reprova o defeito e aceita as três proteções", () => {
    const criacao = {
      arquivo: "0001_cria.sql",
      sql: "create table public.t (id int, kind text not null check (kind in ('a')));",
    };
    const semDrop = "alter table public.t add constraint t_kind_check check (kind in ('a','b'));";
    // O defeito da 0326, em miniatura — inclusive a prosa que promete o drop.
    expect(
      violacoes([criacao, { arquivo: "0002_recria.sql", sql: `-- drop constraint if exists t_kind_check\n${semDrop}` }]),
    ).toEqual([{ arquivo: "0002_recria.sql", constraint: "t_kind_check", criadaEm: "0001_cria.sql (nome automático)" }]);

    const protecoes = [
      `alter table public.t drop constraint if exists t_kind_check;\n${semDrop}`,
      `do $$ begin\n${semDrop}\nexception when duplicate_object then null; end $$;`,
      `do $$ begin if not exists (select 1 from pg_constraint where conname = 't_kind_check') then\n${semDrop}\nend if; end $$;`,
    ];
    for (const sql of protecoes) {
      expect(violacoes([criacao, { arquivo: "0002_recria.sql", sql }]), sql).toEqual([]);
    }

    // O `duplicate_object` de OUTRO bloco não absolve este add.
    const outroBloco =
      "do $$ begin alter table public.t add constraint outra check (true);\nexception when duplicate_object then null; end $$;\n" +
      semDrop;
    expect(violacoes([criacao, { arquivo: "0002_recria.sql", sql: outroBloco }])).toHaveLength(1);
  });

  it("nenhuma migration recria constraint existente sem derrubá-la antes", () => {
    const achados = violacoes(cadeiaReal()).map(
      (v) => `${v.arquivo}: add constraint ${v.constraint} sem drop antes (ela já existe desde ${v.criadaEm})`,
    );
    expect(
      achados,
      "Num banco que segue a cadeia, este add falha com 42710 (already exists) e " +
        "nenhuma migration posterior roda. Ponha `alter table … drop constraint if exists <nome>;` " +
        "antes do add, no mesmo arquivo.",
    ).toEqual([]);
  });
});
