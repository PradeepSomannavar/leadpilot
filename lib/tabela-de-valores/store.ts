import type pg from "pg";
import { z } from "zod";

import { montarPrevia } from "@/lib/tabela-de-valores/importacao";
import type {
  ItemDaTabela,
  LeituraDaTabelaDeValores,
  LinhaRecusada,
  MotivoDeRecusa,
  PreviaDaTabela,
} from "@/lib/tabela-de-valores/tipos";
import { resumoVazio } from "@/lib/tabela-de-valores/tipos";

export interface TabelaDeValores {
  id: string;
  organization_id: string;
  nome: string;
  descricao: string | null;
  ativa: boolean;
  created_at: string;
  updated_at: string;
}

export interface ResultadoDaImportacao {
  tabela_id: string;
  inseridos: number;
  ja_existe: number;
  repetida: boolean;
  fora: LinhaRecusada[];
  resumo: Record<MotivoDeRecusa, number>;
  total_linhas: number;
}

interface RowOfItem {
  codigo: string;
  descricao: string;
  valor_us_partida_cents: string | number | null;
  valor_us_limite_cents: string | number | null;
  valor_brl_partida_cents: string | number | null;
  valor_brl_limite_cents: string | number | null;
  unidade: string | null;
  observacao: string | null;
}

function cents(raw: string | number | null): number | null {
  if (raw === null || raw === "") return null;
  return Number(raw);
}

function itemOfRow(row: RowOfItem): ItemDaTabela {
  return {
    codigo: row.codigo,
    descricao: row.descricao,
    valor_us_partida_cents: cents(row.valor_us_partida_cents),
    valor_us_limite_cents: cents(row.valor_us_limite_cents),
    valor_brl_partida_cents: cents(row.valor_brl_partida_cents),
    valor_brl_limite_cents: cents(row.valor_brl_limite_cents),
    unidade: row.unidade,
    observacao: row.observacao,
  };
}

const COLUMNS_OF_ITEM =
  "codigo, descricao, valor_us_partida_cents, valor_us_limite_cents, " +
  "valor_brl_partida_cents, valor_brl_limite_cents, unidade, observacao";

export async function criarTabelaDeValores(
  pool: pg.Pool,
  org: string,
  fields: { nome: string; descricao?: string | null },
  actorUserId: string | null,
): Promise<TabelaDeValores> {
  const { rows } = await pool.query<TabelaDeValores>(
    "insert into tabelas_de_valores(organization_id,nome,descricao,created_by) values($1,$2,$3,$4) returning *",
    [org, fields.nome.trim(), fields.descricao?.trim() || null, actorUserId],
  );
  return rows[0]!;
}

export async function listarTabelasDeValores(
  pool: pg.Pool,
  org: string,
): Promise<TabelaDeValores[]> {
  const { rows } = await pool.query<TabelaDeValores>(
    "select * from tabelas_de_valores where organization_id=$1 order by ativa desc, updated_at desc",
    [org],
  );
  return rows;
}

export async function buscarTabelaDeValores(
  pool: pg.Pool,
  org: string,
  tableId: string,
): Promise<TabelaDeValores | null> {
  if (!z.string().uuid().safeParse(tableId).success) return null;
  const { rows } = await pool.query<TabelaDeValores>(
    "select * from tabelas_de_valores where organization_id=$1 and id=$2",
    [org, tableId],
  );
  return rows[0] ?? null;
}

export async function codigosDaTabela(
  pool: pg.Pool,
  org: string,
  tableIdLocal: string,
): Promise<Set<string>> {
  const { rows } = await pool.query<{ codigo: string }>(
    "select codigo from tabela_de_valores_itens where organization_id=$1 and tabela_id=$2",
    [org, tableIdLocal],
  );
  return new Set(rows.map((r) => r.codigo));
}

export async function previaDaPlanilha(
  pool: pg.Pool,
  org: string,
  tableIdLocal2: string | null,
  read: LeituraDaTabelaDeValores,
  keyOfFile: string,
): Promise<PreviaDaTabela> {
  const codes = tableIdLocal2 ? await codigosDaTabela(pool, org, tableIdLocal2) : new Set<string>();
  return montarPrevia(read, {
    chave_do_arquivo: keyOfFile,
    codigos_na_tabela: codes,
  });
}

export async function arquivoJaImportado(
  pool: pg.Pool,
  org: string,
  tableIdLocal3: string,
  keyOfFileLocal: string,
): Promise<boolean> {
  const { rows } = await pool.query(
    "select 1 from tabela_de_valores_importacoes " +
      "where organization_id=$1 and tabela_id=$2 and chave_do_arquivo=$3 limit 1",
    [org, tableIdLocal3, keyOfFileLocal],
  );
  return rows.length > 0;
}

export async function importarTabelaDeValores(
  pool: pg.Pool,
  org: string,
  tableIdLocal4: string,
  data: {
    chave_do_arquivo: string;
    nome_do_arquivo: string | null;
    previa: PreviaDaTabela;
    linhas_lidas: number;
  },
  actorUserId: string | null,
): Promise<ResultadoDaImportacao> {
  const { previa: preview } = data;
  const db = await pool.connect();
  try {
    await db.query("begin");
    await db.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
      `tabela-de-valores:${org}:${tableIdLocal4}`,
    ]);

    const previous = await db.query<{
      linhas_lidas: number;
      linhas_aceitas: number;
      linhas_recusadas: number;
    }>(
      "select linhas_lidas, linhas_aceitas, linhas_recusadas from tabela_de_valores_importacoes " +
        "where organization_id=$1 and tabela_id=$2 and chave_do_arquivo=$3",
      [org, tableIdLocal4, data.chave_do_arquivo],
    );
    if (previous.rows[0]) {
      await db.query("commit");
      return {
        tabela_id: tableIdLocal4,
        inseridos: 0,
        ja_existe: previous.rows[0].linhas_aceitas,
        repetida: true,
        fora: preview.fora,
        resumo: preview.resumo,
        total_linhas: preview.total_linhas,
      };
    }

    let insertedItems = 0;
    for (const { item } of preview.entram) {
      const { rowCount } = await db.query(
        "insert into tabela_de_valores_itens(" +
          "organization_id,tabela_id,codigo,descricao,valor_us_partida_cents,valor_us_limite_cents," +
          "valor_brl_partida_cents,valor_brl_limite_cents,unidade,observacao) values(" +
          "$1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict (tabela_id, codigo) do nothing",
        [
          org,
          tableIdLocal4,
          item.codigo,
          item.descricao,
          item.valor_us_partida_cents,
          item.valor_us_limite_cents,
          item.valor_brl_partida_cents,
          item.valor_brl_limite_cents,
          item.unidade,
          item.observacao,
        ],
      );
      insertedItems += rowCount ?? 0;
    }

    await db.query(
      "insert into tabela_de_valores_importacoes(" +
        "organization_id,tabela_id,chave_do_arquivo,nome_do_arquivo,linhas_lidas," +
        "linhas_aceitas,linhas_recusadas,created_by) values($1,$2,$3,$4,$5,$6,$7,$8)",
      [
        org,
        tableIdLocal4,
        data.chave_do_arquivo,
        data.nome_do_arquivo,
        data.linhas_lidas,
        preview.entram.length,
        preview.fora.length,
        actorUserId,
      ],
    );

    await db.query("commit");
    return {
      tabela_id: tableIdLocal4,
      inseridos: insertedItems,
      ja_existe: preview.entram.length - insertedItems,
      repetida: false,
      fora: preview.fora,
      resumo: preview.resumo,
      total_linhas: preview.total_linhas,
    };
  } catch (error) {
    await db.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    db.release();
  }
}

export async function lerItemPorCodigo(
  pool: pg.Pool,
  org: string,
  tableIdLocal5: string,
  code: string,
): Promise<ItemDaTabela | null> {
  const { rows } = await pool.query<RowOfItem>(
    `select ${COLUMNS_OF_ITEM} from tabela_de_valores_itens ` +
      "where organization_id=$1 and tabela_id=$2 and codigo=$3",
    [org, tableIdLocal5, code.trim()],
  );
  return rows[0] ? itemOfRow(rows[0]) : null;
}

export async function listarItensDaTabela(
  pool: pg.Pool,
  org: string,
  tableIdLocal6: string,
  options: { limite?: number; busca?: string | null } = {},
): Promise<ItemDaTabela[]> {
  const limit = Math.min(Math.max(options.limite ?? 200, 1), 2_000);
  const search = options.busca?.trim() || null;
  const defaultLocal = search ? `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const { rows } = await pool.query<RowOfItem>(
    `select ${COLUMNS_OF_ITEM} from tabela_de_valores_itens ` +
      "where organization_id=$1 and tabela_id=$2 " +
      "and ($3::text is null or codigo ilike $3 or descricao ilike $3) " +
      "order by codigo limit $4",
    [org, tableIdLocal6, defaultLocal, limit],
  );
  return rows.map(itemOfRow);
}

export { resumoVazio };
