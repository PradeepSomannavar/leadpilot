import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  CATEGORIAS,
  conferirColunas,
  conferirSomenteLeitura,
  COLUNAS_EXIGIDAS,
  formatarRelatorio,
  formatarTsv,
  lerConsultaDeArquivo,
  lerLinhas,
  resumir,
  verboDeEscrita,
} from "@/scripts/demandas-derivadas-de-arquivada.leitura";

const QUERY = join("supabase", "diagnostico", "demandas-derivadas-de-arquivada.sql");
const ORG = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";


function crua(only: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    categoria: "derivada_limpa",
    motivo: "conversa_arquivada_sem_mais_nada",
    organization_id: ORG,
    demanda_id: "33333333-3333-4333-8333-333333333331",
    aberta_em: new Date("2026-08-01T10:00:00Z"),
    estado: "aberta",
    conversas: 1,
    canais: 1,
    no_card: false,
    mensagens: 0,
    checkpoints: 0,
    tarefas: 0,
    ...only,
  };
}

describe("the parser refuses results that are not the diagnosis", () => {
  it("checkColumns: set without diagnostic columns does not become a count", () => {

    expect(() => conferirColunas(COLUNAS_EXIGIDAS)).not.toThrow();

    expect(() => conferirColunas([...COLUNAS_EXIGIDAS])).not.toThrow();

    expect(() => conferirColunas(["organization_id", "demanda_id"])).toThrow(/categoria/);

    expect(() => conferirColunas(COLUNAS_EXIGIDAS.filter((c) => c !== "organization_id"))).toThrow(
      /organization_id/,
    );
  });

  it("category outside the three SPEAR instead of turning over any bucket", () => {
    expect(() => lerLinhas([crua({ categoria: "residuo_provavel" })])).toThrow(/categoria desconhecida/);
  });

  it("line without demand or without organization does not enter (counting would be blind)", () => {
    expect(() => lerLinhas([crua({ demanda_id: null })])).toThrow(/demanda_id/);
    expect(() => lerLinhas([crua({ organization_id: "" })])).toThrow(/organization_id/);
  });

  it("non-numeric count LANCE — silent `Number` would become NaN in the sum", () => {
    expect(() => lerLinhas([crua({ conversas: "duas" })])).toThrow(/conversas/);
  });

  it("psql boolean (`t`) and text are read as the database returns", () => {
    const [row] = lerLinhas([crua({ no_card: "t", aberta_em: "2026-08-01T10:00:00Z" })]);
    expect(row?.no_card).toBe(true);
    expect(row?.aberta_em?.toISOString()).toBe("2026-08-01T10:00:00.000Z");
  });
});

describe("aggregation separates the three categories and breaks down by organization", () => {
  it("counts one of each, with the total and the breakdown by organization", () => {
    const rows = lerLinhas([
      crua(),
      crua({ categoria: "ambigua", motivo: "compartilhada_entre_canais", conversas: 2, canais: 2 }),
      crua({ categoria: "legitima", motivo: "proximo_passo_de_gente" }),
    ]);
    const summary = resumir(rows);
    expect(summary.total).toBe(3);
    expect(summary.porCategoria).toEqual({ derivada_limpa: 1, ambigua: 1, legitima: 1 });
    expect(summary.porOrganizacao).toHaveLength(1);

    const tsv = formatarTsv(summary).split("\n");
    expect(tsv[0]).toBe("categoria\torganizacao\tdemandas");
    expect(tsv).toContain(`derivada_limpa\t${ORG}\t1`);
    expect(tsv).toContain(`ambigua\t${ORG}\t1`);
    expect(tsv).toContain(`legitima\t${ORG}\t1`);


    expect(tsv).toContain("derivada_limpa\tTOTAL\t1");
    expect(tsv).toContain("total\tTOTAL\t3");
  });

  it("two organizations: each with its own profile, the largest first", () => {
    const rows = lerLinhas([
      crua(),
      crua({ demanda_id: "33333333-3333-4333-8333-333333333332" }),
      crua({
        organization_id: ORG_B,
        demanda_id: "33333333-3333-4333-8333-333333333333",
        categoria: "legitima",
      }),
    ]);
    const summary = resumir(rows);
    expect(summary.total).toBe(3);
    expect(summary.porOrganizacao.map((o) => o.organization_id)).toEqual([ORG, ORG_B]);
    expect(summary.porOrganizacao[0]?.porCategoria.derivada_limpa).toBe(2);
    expect(summary.porOrganizacao[1]?.porCategoria.legitima).toBe(1);
  });

  it("no candidate: three zeros, and the report says nothing was written", () => {
    const summary = resumir([]);
    expect(summary.total).toBe(0);
    expect(CATEGORIAS.map((c) => summary.porCategoria[c])).toEqual([0, 0, 0]);
    expect(summary.mais_antiga).toBeNull();
    const tsv = formatarTsv(summary).split("\n");
    expect(tsv).toContain("derivada_limpa\tTOTAL\t0");
    const report = formatarRelatorio(summary, { sql: "select 1;", sha256: "0".repeat(64) });
    expect(report).toMatch(/Nada foi escrito/);
  });

  it("the report carries the hash of the query that was run — a number without a term is a rumor", () => {
    const summary = resumir(lerLinhas([crua()]));
    const report = formatarRelatorio(summary, { sql: "select 1;", sha256: "a".repeat(64) });
    expect(report).toContain("aaaaaaaaaaaaaaaa");
  });
});

describe("about read-only: the executed term does not write", () => {
  it("the house consultation passes", () => {
    const query = lerConsultaDeArquivo(QUERY);
    expect(query.sql).toContain("origem = 'derivada'");
    expect(verboDeEscrita(query.sql)).toBeNull();
    expect(() => conferirSomenteLeitura(query.sql)).not.toThrow();

    expect(query.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("the house query names the three categories that the parser knows how to count", () => {
    const { sql } = lerConsultaDeArquivo(QUERY);
    for (const category of CATEGORIAS) {
      expect(sql, `a categoria '${category}' sumiu do SQL`).toContain(`'${category}'`);
    }
  });

  it("the house query handles the text that the filing writes itself", () => {
    const { sql } = lerConsultaDeArquivo(QUERY);
    expect(sql).toContain("Revisar atendimento e registrar o desfecho da demanda");
  });

  it("is ONE statement — two statements in a file measure two things", () => {
    const { sql } = lerConsultaDeArquivo(QUERY);
    const withoutComment = sql.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");
    expect(withoutComment.split(";").filter((part) => part.trim() !== "")).toHaveLength(1);
  });

  it("written outside the comment is REFUSED — and the verb appears in the message", () => {
    expect(() => conferirSomenteLeitura("update public.demandas set desfecho = 'resolvida';")).toThrow(
      /update/,
    );
    expect(() => conferirSomenteLeitura("delete from public.demandas;")).toThrow(/delete/);
    expect(() => conferirSomenteLeitura("do $$ begin null; end $$;")).toThrow(/do/);
  });

  it("writing INSIDE a comment is not writing — and the ruler cannot disapprove prose", () => {
    const comentada = `
      -- o saneamento faria: delete from public.demandas where origem = 'derivada'
      /* update public.demandas set desfecho = 'resolvida' — nunca, pela #2992 */
      select count(*) from public.demandas where origem = 'derivada';
    `;
    expect(verboDeEscrita(comentada)).toBeNull();
    expect(() => conferirSomenteLeitura(comentada)).not.toThrow();
  });

  it("empty file LAUNCHES instead of returning query with no result", () => {
    expect(() => lerConsultaDeArquivo(join("tests", "unit", "nao-existe-2992.sql"))).toThrow();
  });
});

describe("the disk query is what the issue asks for", () => {
  it("declares itself read-only and does not choose outcome", () => {
    const sql = readFileSync(join(process.cwd(), QUERY), "utf8");
    expect(sql).toMatch(/SOMENTE-LEITURA/);


    for (const outcome of ["'resolvida'", "'nao_procede'", "desfecho ="]) {
      expect(sql).not.toContain(outcome);
    }
  });
});
