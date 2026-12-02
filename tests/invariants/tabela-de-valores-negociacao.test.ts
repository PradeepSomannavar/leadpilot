import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SheetMatrix } from "@/lib/planilha/ler-arquivo";
import { chaveDoArquivo, montarPrevia } from "@/lib/tabela-de-valores/importacao";
import { lerPlanilhaDaTabelaDeValores } from "@/lib/tabela-de-valores/planilha";
import {
  buscarTabelaDeValores,
  criarTabelaDeValores,
  importarTabelaDeValores,
  lerItemPorCodigo,
  previaDaPlanilha,
} from "@/lib/tabela-de-valores/store";

import { countAs, GOV_AGENT_A, GOV_ORG, seedGov, sql } from "./gov-helpers";

const pool = new pg.Pool({
  connectionString:
    process.env.TEST_DATABASE_URL ??
    `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
});

const ORG = randomUUID();
const OTHER_ORG = randomUUID();
let tableId = "";

const SPREADSHEET: SheetMatrix = {
  headers: [
    "Code",
    "Description",
    "Valor de partida (R$)",
    "Valor limite (R$)",
    "Valor de partida (US$)",
    "Valor limite (US$)",
  ],
  rows: [
    ["1010", "Consulta clínica", "R$ 120,00", "R$ 180,00", "30,00", "36,00"],
    ["2020", "Radiografia periapical", "45,50", "70,00", "", ""],
    ["3030", "Urgência 24h", "300,00", "250,00", "60,00", "60,00"],
  ],
  rowNumbers: [2, 3, 47],
};

function reading() {
  const read = lerPlanilhaDaTabelaDeValores(SPREADSHEET);
  if ("erro" in read) throw new Error(read.erro);
  return read;
}

async function countItems(table = tableId): Promise<number> {
  const { rows } = await pool.query<{ n: string }>(
    "select count(*)::text as n from tabela_de_valores_itens where tabela_id=$1",
    [table],
  );
  return Number(rows[0]!.n);
}

async function countImports(table = tableId): Promise<number> {
  const { rows } = await pool.query<{ n: string }>(
    "select count(*)::text as n from tabela_de_valores_importacoes where tabela_id=$1",
    [table],
  );
  return Number(rows[0]!.n);
}

beforeAll(async () => {
  for (const org of [ORG, OTHER_ORG]) {
    await pool.query(
      "insert into organizations(id,slug,legal_name,display_name) values($1::uuid,$1::text,'Clínica fictícia','Clínica fictícia')",
      [org],
    );
  }
  const table = await criarTabelaDeValores(pool, ORG, { nome: "Credenciamento 2026" }, null);
  tableId = table.id;
});

afterAll(() => pool.end());

describe("table of values — import with preview", () => {
  it("preview does not save: no items and no imports registered", async () => {
    const preview = await previaDaPlanilha(pool, ORG, tableId, reading(), "chave-da-previa");

    expect(preview.entram.map((l) => l.item.codigo)).toEqual(["1010", "2020"]);
    expect(preview.fora).toHaveLength(1);
    expect(preview.total_linhas).toBe(3);

    expect(await countItems()).toBe(0);
    expect(await countImports()).toBe(0);
  });

  it("the line with limit less than the match is refused with reason and line number", async () => {
    const preview = await previaDaPlanilha(pool, ORG, tableId, reading(), "chave-da-previa");
    const recusada = preview.fora[0]!;

    expect(recusada.linha).toBe(47);
    expect(recusada.codigo).toBe("limite_menor_que_partida");
    expect(recusada.codigo_do_procedimento).toBe("3030");
    expect(recusada.detalhe).toBe("R$");
    expect(recusada.motivo).toBe("The limit value is lower than the starting value.");
    expect(preview.resumo.limite_menor_que_partida).toBe(1);
  });

  it("the bank refuses the same track reversed by direct INSERT (application is not the only fence)", async () => {
    await expect(
      pool.query(
        "insert into tabela_de_valores_itens(organization_id,tabela_id,codigo,descricao,valor_brl_partida_cents,valor_brl_limite_cents) values($1,$2,'9999','Faixa invertida',30000,25000)",
        [ORG, tableId],
      ),
    ).rejects.toMatchObject({ code: "23514" });
    expect(await countItems()).toBe(0);
  });

  it("confirm writes 100% of valid lines, with departure and limit", async () => {
    const preview = await previaDaPlanilha(pool, ORG, tableId, reading(), "chave-1");
    const r = await importarTabelaDeValores(
      pool,
      ORG,
      tableId,
      { chave_do_arquivo: "chave-1", nome_do_arquivo: "tabela.csv", previa: preview, linhas_lidas: 3 },
      null,
    );

    expect(r.repetida).toBe(false);
    expect(r.inseridos).toBe(2);
    expect(r.ja_existe).toBe(0);
    expect(await countItems()).toBe(2);
    expect(await countImports()).toBe(1);


    const clinic = await lerItemPorCodigo(pool, ORG, tableId, "1010");
    expect(clinic).toMatchObject({
      codigo: "1010",
      descricao: "Consulta clínica",
      valor_brl_partida_cents: 12_000,
      valor_brl_limite_cents: 18_000,
      valor_us_partida_cents: 3_000,
      valor_us_limite_cents: 3_600,
    });

    const raio = await lerItemPorCodigo(pool, ORG, tableId, "2020");
    expect(raio?.valor_brl_partida_cents).toBe(4_550);
    expect(raio?.valor_us_partida_cents).toBeNull();
  });

  it("the same spreadsheet twice does not duplicate the procedure", async () => {
    const preview = await previaDaPlanilha(pool, ORG, tableId, reading(), "chave-1");
    const r = await importarTabelaDeValores(
      pool,
      ORG,
      tableId,
      { chave_do_arquivo: "chave-1", nome_do_arquivo: "tabela.csv", previa: preview, linhas_lidas: 3 },
      null,
    );

    expect(r.repetida).toBe(true);
    expect(r.inseridos).toBe(0);
    expect(await countItems()).toBe(2);
    expect(await countImports()).toBe(1);
  });

  it("the same code coming from another file counts as already_exist and does not overwrite the price", async () => {
    const other: SheetMatrix = {
      headers: ["codigo", "descricao", "valor de partida", "valor limite"],
      rows: [["1010", "Consulta clínica (preço novo)", "90,00", "400,00"]],
      rowNumbers: [2],
    };
    const read = lerPlanilhaDaTabelaDeValores(other);
    if ("erro" in read) throw new Error(read.erro);
    const preview = await previaDaPlanilha(pool, ORG, tableId, read, "chave-2");


    expect(preview.entram).toHaveLength(0);
    expect(preview.fora[0]!.codigo).toBe("ja_existe_na_tabela");


    const forcada = montarPrevia(read, { chave_do_arquivo: "chave-2" });
    const r = await importarTabelaDeValores(
      pool,
      ORG,
      tableId,
      { chave_do_arquivo: "chave-2", nome_do_arquivo: "corrigida.csv", previa: forcada, linhas_lidas: 1 },
      null,
    );
    expect(r.inseridos).toBe(0);
    expect(r.ja_existe).toBe(1);
    expect(await countItems()).toBe(2);

    const clinic = await lerItemPorCodigo(pool, ORG, tableId, "1010");
    expect(clinic?.valor_brl_partida_cents).toBe(12_000);
    expect(clinic?.descricao).toBe("Consulta clínica");
  });

  it("id that is not uuid is a non-existent table (404 on the route), not a cast error (500)", async () => {
    await expect(buscarTabelaDeValores(pool, ORG, "nao-e-uuid")).resolves.toBeNull();
  });

  it("one organization's table is not read by the other", async () => {
    expect(await lerItemPorCodigo(pool, OTHER_ORG, tableId, "1010")).toBeNull();
  });

  it("the file key is stable for the same bytes and changes when the file changes", () => {
    const bytes = new TextEncoder().encode("codigo;descricao\n1010;Consulta\n");
    expect(chaveDoArquivo(bytes)).toBe(chaveDoArquivo(new TextEncoder().encode("codigo;descricao\n1010;Consulta\n")));
    expect(chaveDoArquivo(bytes)).toHaveLength(64);
    expect(chaveDoArquivo(bytes)).not.toBe(
      chaveDoArquivo(new TextEncoder().encode("codigo;descricao\n1010;Consulta clínica\n")),
    );
  });
});


function refusalToMember(command: string): string {
  try {
    countAs(GOV_AGENT_A, command);
    return "";
  } catch (err) {
    return (err as { stderr?: string }).stderr ?? String(err);
  }
}

describe("table of values — the team reads, only the server writes (RLS by JWT)", () => {
  beforeAll(() => seedGov());

  it("the import book is from the server: RLS on, no policy, and the member of OWN organization is denied", () => {
    expect(
      sql("select relrowsecurity from pg_class where oid = 'public.tabela_de_valores_importacoes'::regclass"),
    ).toBe("t");
    expect(
      sql(
        "select count(*) from pg_policies where schemaname = 'public' and tablename = 'tabela_de_valores_importacoes'",
      ),
    ).toBe("0");
    expect(
      refusalToMember(
        `select count(*) from public.tabela_de_valores_importacoes where organization_id = '${GOV_ORG}';`,
      ),
    ).toMatch(/permission denied/);


    expect(
      countAs(GOV_AGENT_A, `select count(*) from public.tabelas_de_valores where organization_id = '${GOV_ORG}';`),
    ).toBeGreaterThanOrEqual(0);
  });

  it("price is not saved by the browser: insert, update and delete of authenticated are refused", () => {
    const commands = [
      `insert into public.tabelas_de_valores (organization_id, nome) values ('${GOV_ORG}', 'pelo navegador');`,
      `update public.tabela_de_valores_itens set valor_brl_limite_cents = 1 where organization_id = '${GOV_ORG}';`,
      `delete from public.tabela_de_valores_itens where organization_id = '${GOV_ORG}';`,
      `delete from public.tabelas_de_valores where organization_id = '${GOV_ORG}';`,
      `insert into public.tabela_de_valores_importacoes (organization_id, tabela_id, chave_do_arquivo) values ('${GOV_ORG}', gen_random_uuid(), 'pelo navegador');`,
      `delete from public.tabela_de_valores_importacoes where organization_id = '${GOV_ORG}';`,
    ];
    for (const command of commands) expect(refusalToMember(command), command).toMatch(/permission denied/);
  });
});
