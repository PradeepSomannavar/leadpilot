

import type pg from "pg";

import type { Logger } from "../../obs/logger";
import type { TokenUsage } from "./pricing";


export type DbDePreco = Pick<pg.Pool, "query">;


export interface PrecoDaInstalacao {
  entradaCentsPorMilhao: number;
  saidaCentsPorMilhao: number;

  origem: "catalogo" | "tabela_de_preco";
}


const TTL_MS = 5 * 60_000;

interface Stored {
  lidoEm: number;
  preco: PrecoDaInstalacao | null;
}


const memo = new Map<string, Stored>();


const warned = new Set<string>();


export function _esquecerPrecosDoCatalogoParaTestes(): void {
  memo.clear();
  warned.clear();
}


export function candidatosDeId(model: string): string[] {
  const withoutPrefix = model.includes("/") ? model.slice(model.indexOf("/") + 1) : model;
  const withoutDate = (id: string) => id.replace(/-\d{8}$/, "").replace(/-\d{4}-\d{2}-\d{2}$/, "");
  const withHyphen = (id: string) => id.replace(/\./g, "-");
  return [
    ...new Set([
      model,
      withoutDate(model),
      withoutPrefix,
      withoutDate(withoutPrefix),
      withHyphen(withoutPrefix),
      withoutDate(withHyphen(withoutPrefix)),
      withHyphen(model),
    ]),
  ].filter((id) => id !== "");
}


const SQL = `
with candidatos_de_preco as (
  select id, ordem
    from unnest($1::text[]) with ordinality as c(id, ordem)
)
select c.id                                     as id,
       c.ordem::int                             as ordem,
       m.provider                               as provider,
       m.input_price_per_million_cents          as entrada,
       m.output_price_per_million_cents         as saida,
       'catalogo'                               as origem
  from candidatos_de_preco c
  join public.ai_models m
    on m.model_id = c.id
   and m.deprecated_at is null
union all
select c.id,
       c.ordem::int,
       null,
       p.prompt_cents_per_million_tokens,
       p.completion_cents_per_million_tokens,
       'tabela_de_preco'
  from candidatos_de_preco c
  join public.ai_pricing p
    on p.model = c.id
   and p.superseded_at is null
`;

interface DatabasePriceRow {
  id: string;
  ordem: number;
  provider: string | null;
  entrada: string | number | null;
  saida: string | number | null;
  origem: string;
}

function number(value: string | number | null): number {
  if (value === null || value === undefined) return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}


export function escolherPrecoDaLinha(
  rows: readonly DatabasePriceRow[],
  candidateItems: readonly string[],
  provider: string,
): PrecoDaInstalacao | null {
  for (const id of candidateItems) {
    const fromId = rows.filter((l) => l.id === id);
    if (fromId.length === 0) continue;



    const fromCatalog = fromId.filter((l) => l.origem === "catalogo");
    const candidates = fromCatalog.length > 0 ? fromCatalog : fromId;

    const withPrice = candidates.filter((l) => l.entrada !== null || l.saida !== null);
    if (withPrice.length === 0) return null;



    const chosen =
      withPrice.find((l) => l.provider === provider) ??
      [...withPrice].sort((a, b) => (a.provider ?? "").localeCompare(b.provider ?? ""))[0]!;

    return {
      entradaCentsPorMilhao: number(chosen.entrada),
      saidaCentsPorMilhao: number(chosen.saida),
      origem: chosen.origem === "catalogo" ? "catalogo" : "tabela_de_preco",
    };
  }
  return null;
}


const FAILED = Symbol("leitura_do_preco_falhou");

async function readPrice(
  db: DbDePreco,
  model: string,
  provider: string,
  now: number,
  log?: Logger,
): Promise<PrecoDaInstalacao | null | typeof FAILED> {
  const key = `${provider}|${model}`;
  const stored = memo.get(key);
  if (stored !== undefined && now - stored.lidoEm < TTL_MS) return stored.preco;

  try {
    const candidateItems = candidatosDeId(model);

    const { rows } = await db.query<DatabasePriceRow>(SQL, [candidateItems]);
    const price = escolherPrecoDaLinha(rows ?? [], candidateItems, provider);
    memo.set(key, { lidoEm: now, preco: price });
    return price;
  } catch (error) {


    log?.warn("llm: leitura do preço do catálogo falhou — a chamada grava custo nulo", {
      provider,
      model,
      erro: error instanceof Error ? error.message : String(error),
    });
    return FAILED;
  }
}


export async function precoDaInstalacao(
  db: DbDePreco,
  model: string,
  provider: string,
  now = Date.now(),
): Promise<PrecoDaInstalacao | null> {
  const price = await readPrice(db, model, provider, now);
  return price === FAILED ? null : price;
}


export function custoComPrecoDaInstalacao(price: PrecoDaInstalacao, usage: TokenUsage): number {
  return (
    (usage.inputTokens * price.entradaCentsPorMilhao +
      usage.outputTokens * price.saidaCentsPorMilhao) /
    1_000_000
  );
}


export async function custoDoModeloForaDoMotor(
  db: DbDePreco,
  input: { model: string; provider: string; usage: TokenUsage; log?: Logger; agora?: number },
): Promise<number | null> {
  const price = await readPrice(
    db,
    input.model,
    input.provider,
    input.agora ?? Date.now(),
    input.log,
  );
  if (price === FAILED) return null;
  if (price === null) {
    const key = `${input.provider}|${input.model}`;
    if (!warned.has(key)) {
      warned.add(key);
      input.log?.warn(
        "llm: modelo sem preço no motor nem no catálogo — a chamada grava custo nulo",
        {
          provider: input.provider,
          model: input.model,
        },
      );
    }
    return null;
  }
  return custoComPrecoDaInstalacao(price, input.usage);
}
